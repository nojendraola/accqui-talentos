// Mocked boundary/orchestration tests only. No hosted DB, provider, credentials,
// pg import or Cloud SQL connection. Reading reviewed SQL bytes is not SQL execution.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  ACCEPTANCE_SHA256, BACKUP_MAX_AGE_MS, FOUNDATION_KEY, MIGRATION_KEY,
  MIGRATION_SHA256, MODE, QUERIES, STAGING_MAX_AGE_MS, TARGETS,
  RewardsEssentialMailMigrationError, assertBoundary, assertRegistryState,
  classifyError, prepareArtifacts, registryDigest, runMigration, sha256,
  validateBackupReceipt, validateStagingReceipt,
} from "../../scripts/gcp/rewards-essential-mail-migration.mjs";

const now = Date.parse("2026-10-07T20:00:00.000Z");
const iso = (offset = 0) => new Date(now + offset).toISOString();
const directory = process.env.ACCQUI_REWARDS_MAIL_TEST_SQL_DIRECTORY
  ?? fileURLToPath(new URL("../../infra/gcp/sql/messaging/", import.meta.url));
const migrationBytes = readFileSync(join(directory, "008_rewards_essential_mail.sql"));
const acceptanceBytes = readFileSync(join(directory, "009_rewards_essential_mail_acceptance.sql"));
const artifacts = prepareArtifacts(migrationBytes, acceptanceBytes);
const keys = [FOUNDATION_KEY];
const counts = { outbox: 7, sends: 2, suppressions: 1, bindings: 0 };
const codeIs = (code) => (error) => error instanceof RewardsEssentialMailMigrationError && error.code === code;

function boundaryEnv(target = "staging") {
  const expected = TARGETS[target];
  return {
    ACCQUI_REWARDS_ESSENTIAL_MAIL_TARGET: target,
    ACCQUI_REWARDS_ESSENTIAL_MAIL_MODE: MODE,
    GOOGLE_CLOUD_PROJECT: expected.project,
    ACCQUI_PLATFORM_SQL_INSTANCE: expected.instance,
    ACCQUI_PLATFORM_SQL_DATABASE: expected.database,
    ACCQUI_PLATFORM_SQL_USER: expected.sqlUser,
    ACCQUI_PLATFORM_MIGRATION_SERVICE_ACCOUNT: expected.serviceAccount,
    CLOUD_RUN_JOB: expected.job,
    CLOUD_RUN_EXECUTION: `${expected.job}-abcde`,
    CLOUD_RUN_TASK_COUNT: "1", CLOUD_RUN_TASK_INDEX: "0", CLOUD_RUN_TASK_ATTEMPT: "0",
    [expected.approvalEnv]: expected.approval,
    [expected.registryEnv]: registryDigest(keys),
  };
}
function stagingReceipt(overrides = {}) {
  const expected = TARGETS.staging;
  return { version: 1, classification: "applied_008_accepted_009_rollback",
    target: "staging", project: expected.project, instance: expected.instance,
    database: expected.database, sqlUser: expected.sqlUser, serviceAccount: expected.serviceAccount,
    job: expected.job, execution: `${expected.job}-abcde`,
    migrationSha256: MIGRATION_SHA256, acceptanceSha256: ACCEPTANCE_SHA256,
    registryBeforeSha256: registryDigest(keys), registryAfterSha256: registryDigest([...keys, MIGRATION_KEY]),
    acceptanceRollback: true, counts: { ...counts }, completedAt: iso(-60_000), ...overrides };
}
function backupReceipt(overrides = {}) {
  return { version: 1, project: TARGETS.production.project, instance: TARGETS.production.instance,
    database: TARGETS.production.database, backupId: "123456789", backupType: "ON_DEMAND",
    status: "SUCCESSFUL", completedAt: iso(-120_000), recoverable: true,
    restoreVerifiedBackupId: "123456789", restoreVerifiedAt: iso(-60_000), ...overrides };
}
function productionEnv() {
  const receipt = JSON.stringify(stagingReceipt());
  return { ...boundaryEnv("production"),
    ACCQUI_REWARDS_ESSENTIAL_MAIL_STAGING_RECEIPT_JSON: receipt,
    ACCQUI_REWARDS_ESSENTIAL_MAIL_STAGING_RECEIPT_SHA256: sha256(receipt),
    ACCQUI_REWARDS_ESSENTIAL_MAIL_PRODUCTION_BACKUP_RECEIPT_JSON: JSON.stringify(backupReceipt()) };
}
function mockRuntime(env = boundaryEnv(), overrides = {}) {
  const calls = [], queries = [];
  let applied = false;
  const single = (row) => ({ rows: [row] });
  const client = {
    on(event) { calls.push(["client.on", event]); },
    release(destroy) { calls.push(["release", destroy]); },
    async query(sql) {
      queries.push(sql);
      if (overrides.query) {
        const result = await overrides.query(sql, { applied, queries });
        if (result !== undefined) return result;
      }
      if (sql === QUERIES.identity) return single({ database: TARGETS[env.ACCQUI_REWARDS_ESSENTIAL_MAIL_TARGET].database,
        session_user: env.ACCQUI_PLATFORM_SQL_USER, current_user: env.ACCQUI_PLATFORM_SQL_USER, least_privilege: true });
      if (sql === QUERIES.lock) return single({ locked: true });
      if (sql === QUERIES.unlock) return single({ unlocked: true });
      if (sql === QUERIES.foundation) return single({ schema_exists: true, registry_exists: true, foundation_tables: 5, owners_match: true });
      if (sql === QUERIES.registry) return { rows: (applied ? [...keys, MIGRATION_KEY] : keys).map((migration_key) => ({ migration_key })) };
      if (sql === QUERIES.objects) return single(applied ? { relations: 5, routines: 4 } : { relations: 0, routines: 0 });
      if (sql === QUERIES.countsBefore || sql === QUERIES.countsAfter) return single({ ...counts });
      if (sql === artifacts.migrationSql) { applied = true; return []; }
      if (sql === artifacts.acceptanceSql || sql === "ROLLBACK") return [];
      throw new Error("unexpected mock query must not be printed");
    },
  };
  class Connector {
    constructor() { calls.push(["connector"]); }
    async getOptions(options) { calls.push(["getOptions", options]); return { stream: "mock-private-IAM" }; }
    async close() { calls.push(["close"]); if (overrides.close) throw new Error("sensitive cleanup error"); }
  }
  class Pool {
    constructor(options) { calls.push(["pool", options]); }
    on(event) { calls.push(["pool.on", event]); }
    async connect() { calls.push(["connect"]); if (overrides.connect) throw new Error("sensitive connection error"); return client; }
    async end() { calls.push(["end"]); }
  }
  const dependencies = {
    now: overrides.now ?? (() => now),
    async readFile(path) {
      calls.push(["readFile", path]);
      if (overrides.readFile) return overrides.readFile(path);
      return path.endsWith("008_rewards_essential_mail.sql") ? migrationBytes : acceptanceBytes;
    },
    async runtimeIdentity() { calls.push(["runtimeIdentity"]); return overrides.identity ?? env.ACCQUI_PLATFORM_MIGRATION_SERVICE_ACCOUNT; },
    async loadDriver() { calls.push(["loadDriver"]); return { Connector, Pool, IpAddressTypes: { PRIVATE: "PRIVATE" }, AuthTypes: { IAM: "IAM" } }; },
  };
  return { calls, queries, dependencies, run: () => runMigration(env, dependencies) };
}
function noCloudAccess(mock) {
  assert.equal(mock.calls.some(([name]) => ["runtimeIdentity", "loadDriver", "connector", "connect"].includes(name)), false);
  assert.equal(mock.queries.length, 0);
}
function cleanupWasComplete(mock) {
  assert.deepEqual(mock.calls.filter(([name]) => ["release", "end", "close"].includes(name)),
    [["release", true], ["end"], ["close"]]);
  assert.ok(mock.queries.includes("ROLLBACK"));
  assert.ok(mock.queries.includes(QUERIES.unlock));
}

test("import is inert with no cloud dependencies installed or runtime configuration", () => {
  const url = new URL("../../scripts/gcp/rewards-essential-mail-migration.mjs", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(url)});`], { env: {}, encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, "");
  assert.equal(child.stderr, "");
});
test("CLI refuses extra flags, including misleading dry-run, before any cloud access", () => {
  const path = fileURLToPath(new URL("../../scripts/gcp/rewards-essential-mail-migration.mjs", import.meta.url));
  for (const flag of ["--dry-run", "--sql=SELECT-private", "--acceptance-only"]) {
    const child = spawnSync(process.execPath, [path, flag], { env: boundaryEnv(), encoding: "utf8" });
    assert.equal(child.status, 1);
    assert.equal(child.stderr, "");
    assert.deepEqual(JSON.parse(child.stdout), { status: "failed", code: "BOUNDARY_MODE", phase: "preflight",
      migrationOutcome: "not_started", classification: "refused_before_apply" });
  }
});

test("exact targets require explicit mode and target-specific approvals", () => {
  for (const target of ["staging", "production"]) {
    const env = boundaryEnv(target), boundary = assertBoundary(env);
    assert.equal(boundary.target, target);
    assert.equal(boundary.sqlUser, TARGETS[target].sqlUser);
    assert.equal(boundary.instance, TARGETS[target].instance);
    assert.throws(() => assertBoundary({ ...env, [TARGETS[target].approvalEnv]: TARGETS[target === "staging" ? "production" : "staging"].approval }), codeIs("BOUNDARY_APPROVAL"));
    assert.throws(() => assertBoundary({ ...env, ACCQUI_PLATFORM_SQL_USER: `${TARGETS[target].sqlUser}.gserviceaccount.com` }), codeIs("BOUNDARY_SQL_USER"));
  }
});

const boundaryMutations = [
  ["target absent", "ACCQUI_REWARDS_ESSENTIAL_MAIL_TARGET", undefined, "BOUNDARY_TARGET"],
  ["target production against staging", "ACCQUI_REWARDS_ESSENTIAL_MAIL_TARGET", "production", "BOUNDARY_INSTANCE"],
  ["unknown target", "ACCQUI_REWARDS_ESSENTIAL_MAIL_TARGET", "preview", "BOUNDARY_TARGET"],
  ["prototype target", "ACCQUI_REWARDS_ESSENTIAL_MAIL_TARGET", "constructor", "BOUNDARY_TARGET"],
  ["mode absent", "ACCQUI_REWARDS_ESSENTIAL_MAIL_MODE", undefined, "BOUNDARY_MODE"],
  ["generic SQL mode", "ACCQUI_REWARDS_ESSENTIAL_MAIL_MODE", "sql", "BOUNDARY_MODE"],
  ["acceptance-only mode", "ACCQUI_REWARDS_ESSENTIAL_MAIL_MODE", "acceptance-only", "BOUNDARY_MODE"],
  ["other project", "GOOGLE_CLOUD_PROJECT", "another-project", "BOUNDARY_PROJECT"],
  ["Rewards ledger instance", "ACCQUI_PLATFORM_SQL_INSTANCE", "accqui-rewards-production:europe-west2:accqui-rewards-production", "BOUNDARY_INSTANCE"],
  ["other DB", "ACCQUI_PLATFORM_SQL_DATABASE", "postgres", "BOUNDARY_DATABASE"],
  ["owner credential", "ACCQUI_PLATFORM_SQL_USER", "postgres", "BOUNDARY_SQL_USER"],
  ["super credential", "ACCQUI_PLATFORM_SQL_USER", "super_admin", "BOUNDARY_SQL_USER"],
  ["runtime SQL user", "ACCQUI_PLATFORM_SQL_USER", "accqui-platform-runtime-stg@accqui-rewards-production.iam", "BOUNDARY_SQL_USER"],
  ["production migration SA", "ACCQUI_PLATFORM_MIGRATION_SERVICE_ACCOUNT", TARGETS.production.serviceAccount, "BOUNDARY_SERVICE_ACCOUNT"],
  ["generic approval", TARGETS.staging.approvalEnv, "true", "BOUNDARY_APPROVAL"],
  ["missing approval", TARGETS.staging.approvalEnv, undefined, "BOUNDARY_APPROVAL"],
  ["whitespace target", "ACCQUI_PLATFORM_SQL_USER", ` ${TARGETS.staging.sqlUser}`, "BOUNDARY_SQL_USER"],
  ["other job", "CLOUD_RUN_JOB", "some-other-job", "BOUNDARY_JOB"],
  ["other execution", "CLOUD_RUN_EXECUTION", "some-other-job-abcde", "BOUNDARY_EXECUTION"],
  ["invalid execution", "CLOUD_RUN_EXECUTION", `${TARGETS.staging.job}-abcde\n`, "BOUNDARY_EXECUTION"],
  ["multiple tasks", "CLOUD_RUN_TASK_COUNT", "2", "BOUNDARY_TASK"],
  ["other index", "CLOUD_RUN_TASK_INDEX", "1", "BOUNDARY_TASK"],
  ["retry", "CLOUD_RUN_TASK_ATTEMPT", "1", "BOUNDARY_TASK"],
  ["registry pin absent", TARGETS.staging.registryEnv, undefined, "BOUNDARY_REGISTRY_DIGEST"],
  ["registry pin invalid", TARGETS.staging.registryEnv, "wrong", "BOUNDARY_REGISTRY_DIGEST"],
  ["relative SQL directory", "ACCQUI_REWARDS_ESSENTIAL_MAIL_SQL_DIRECTORY", "sql", "BOUNDARY_SQL_DIRECTORY"],
];
for (const [name, key, value, code] of boundaryMutations) {
  test(`refuses ${name} before artifact/connector/DB access`, async () => {
    const mock = mockRuntime({ ...boundaryEnv(), [key]: value });
    const result = await mock.run();
    assert.equal(result.code, code);
    assert.equal(result.classification, "refused_before_apply");
    assert.equal(mock.calls.length, 0);
    noCloudAccess(mock);
  });
}
for (const key of ["DATABASE_URL", "PGPASSWORD", "PGHOST", "PGUSER", "PGDATABASE", "PGSERVICE", "PGPASSFILE", "PGOPTIONS", "PGSSLROOTCERT", "PGSSLCERT",
  "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_OAUTH_ACCESS_TOKEN", "CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE", "CLOUDSDK_AUTH_ACCESS_TOKEN"]) {
  test(`refuses credential override ${key}, including empty presence`, async () => {
    for (const value of ["do-not-read-or-echo", ""]) {
      const mock = mockRuntime({ ...boundaryEnv(), [key]: value });
      assert.equal((await mock.run()).code, "BOUNDARY_CREDENTIAL_OVERRIDE");
      noCloudAccess(mock);
    }
  });
}

test("hashes reviewed raw bytes and preserves each file's own transaction", () => {
  assert.equal(sha256(migrationBytes), MIGRATION_SHA256);
  assert.equal(sha256(acceptanceBytes), ACCEPTANCE_SHA256);
  assert.equal(artifacts.migrationSql, migrationBytes.toString("utf8").split("\n").slice(1).join("\n"));
  assert.equal(artifacts.acceptanceSql, acceptanceBytes.toString("utf8").split("\n").slice(1).join("\n"));
  assert.match(artifacts.migrationSql, /\nBEGIN;\n/u);
  assert.match(artifacts.migrationSql, /COMMIT;\n$/u);
  assert.match(artifacts.acceptanceSql, /ROLLBACK;\n$/u);
  assert.doesNotMatch(artifacts.migrationSql + artifacts.acceptanceSql, /\\set/u);
});
for (const [filename, expectedCode] of [["008_rewards_essential_mail.sql", "MIGRATION_CHECKSUM"], ["009_rewards_essential_mail_acceptance.sql", "ACCEPTANCE_CHECKSUM"]]) {
  test(`changed ${filename} is rejected before identity lookup or SDK import`, async () => {
    const mock = mockRuntime(boundaryEnv(), { readFile: (path) => {
      const bytes = path.endsWith("008_rewards_essential_mail.sql") ? migrationBytes : acceptanceBytes;
      return path.endsWith(filename) ? Buffer.concat([bytes, Buffer.from("\n")]) : bytes;
    } });
    assert.equal((await mock.run()).code, expectedCode);
    noCloudAccess(mock);
  });
}
test("missing artifact errors are classified without echoing file errors", async () => {
  const mock = mockRuntime(boundaryEnv(), { readFile: () => { throw new Error("secret path and SQL"); } });
  const result = await mock.run();
  assert.equal(result.code, "ARTIFACT_READ_FAILED");
  assert.doesNotMatch(JSON.stringify(result), /secret|SQL/u);
  noCloudAccess(mock);
});

test("registry digest is order-independent and pinned over the complete bounded registry", () => {
  const registry = [FOUNDATION_KEY, "platform/001_authorisation"];
  assert.equal(registryDigest(registry), registryDigest([...registry].reverse()));
  assert.equal(assertRegistryState(registry, registryDigest(registry)), registryDigest(registry));
  for (const invalid of [[], [FOUNDATION_KEY, FOUNDATION_KEY], [null], ["PII@example.invalid"], Array.from({ length: 257 }, (_, i) => `x/${i}`)]) {
    assert.throws(() => registryDigest(invalid), codeIs("REGISTRY_INVALID"));
  }
  assert.throws(() => assertRegistryState(registry, registryDigest(keys)), codeIs("REGISTRY_MISMATCH"));
  assert.throws(() => assertRegistryState(["platform/001_authorisation"], registryDigest(["platform/001_authorisation"])), codeIs("REGISTRY_INVALID"));
  for (const unexpected of ["messaging/009_rewards_essential_mail_acceptance", "messaging/003_staging_runtime_acl_repair", "messaging/099_unreviewed", "messaging/007_return_reminder_authority"]) {
    const altered = [...keys, unexpected];
    assert.throws(() => assertRegistryState(altered, registryDigest(altered)), codeIs("REGISTRY_INVALID"));
  }
  const prior = [...keys, MIGRATION_KEY];
  assert.throws(() => assertRegistryState(prior, registryDigest(prior)), codeIs("MIGRATION_ALREADY_APPLIED"));
  assert.equal(assertRegistryState(prior, registryDigest(prior), true), registryDigest(prior));
  assert.throws(() => assertRegistryState(keys, registryDigest(keys), true), codeIs("MIGRATION_POSTCONDITION"));
});

test("successful staging receipt must bind reviewed artifacts, exact target, rollback and bounded counts", () => {
  const raw = JSON.stringify(stagingReceipt());
  assert.deepEqual(validateStagingReceipt(raw, sha256(raw), now), { sha256: sha256(raw) });
  assert.throws(() => validateStagingReceipt(raw, "0".repeat(64), now), codeIs("STAGING_RECEIPT_INVALID"));
  for (const mutation of [
    { target: "production" }, { project: "other" }, { instance: TARGETS.production.instance },
    { sqlUser: TARGETS.production.sqlUser }, { serviceAccount: TARGETS.production.serviceAccount },
    { database: "other" }, { job: TARGETS.production.job }, { execution: "other-abcde" },
    { classification: "failed" }, { migrationSha256: "0".repeat(64) }, { acceptanceSha256: "0".repeat(64) },
    { acceptanceRollback: false }, { counts: { ...counts, bindings: 1 } }, { counts: { ...counts, sends: -1 } },
    { counts: { ...counts, sends: Number.MAX_SAFE_INTEGER + 1 } }, { counts: { ...counts, email: "must-not-echo" } },
    { completedAt: iso(1) }, { completedAt: iso(-STAGING_MAX_AGE_MS - 1) }, { completedAt: "2026-02-30T00:00:00.000Z" },
    { extra: "must-not-echo" }, { registryBeforeSha256: "invalid" },
  ]) {
    const invalid = JSON.stringify(stagingReceipt(mutation));
    assert.throws(() => validateStagingReceipt(invalid, sha256(invalid), now), codeIs("STAGING_RECEIPT_INVALID"));
  }
});
test("fresh recoverable backup receipt binds successful on-demand backup and restore to exact production", () => {
  const raw = JSON.stringify(backupReceipt());
  assert.deepEqual(validateBackupReceipt(raw, now), { sha256: sha256(raw) });
  for (const mutation of [
    { project: "other" }, { instance: TARGETS.staging.instance }, { database: "postgres" },
    { backupId: "" }, { backupId: 123 }, { status: "RUNNING" }, { backupType: "AUTOMATED" },
    { recoverable: false }, { restoreVerifiedBackupId: "987654321" },
    { completedAt: iso(-BACKUP_MAX_AGE_MS - 1) }, { completedAt: iso(1) },
    { restoreVerifiedAt: iso(-180_000) }, { restoreVerifiedAt: iso(1) }, { restoreVerifiedAt: null },
    { completedAt: "2026-10-07" }, { extra: "must-not-echo" },
  ]) assert.throws(() => validateBackupReceipt(JSON.stringify(backupReceipt(mutation)), now), codeIs("BACKUP_RECEIPT_INVALID"));
});
test("malformed, missing, oversized and array receipts cannot pass either gate", () => {
  for (const raw of [undefined, "", "{", "[]", "null", " ".repeat(16_385)]) {
    assert.throws(() => validateStagingReceipt(raw, "0".repeat(64), now), codeIs("STAGING_RECEIPT_INVALID"));
    assert.throws(() => validateBackupReceipt(raw, now), codeIs("BACKUP_RECEIPT_INVALID"));
  }
});
test("production requires successful staging first and backup gates before cloud access", async () => {
  for (const key of ["ACCQUI_REWARDS_ESSENTIAL_MAIL_STAGING_RECEIPT_JSON", "ACCQUI_REWARDS_ESSENTIAL_MAIL_STAGING_RECEIPT_SHA256",
    "ACCQUI_REWARDS_ESSENTIAL_MAIL_PRODUCTION_BACKUP_RECEIPT_JSON"]) {
    const env = productionEnv(); delete env[key];
    const mock = mockRuntime(env), result = await mock.run();
    assert.equal(result.classification, "refused_before_apply");
    noCloudAccess(mock);
  }
});
test("production approval remains separate even with all synthetic receipt gates present", async () => {
  const env = productionEnv(); delete env[TARGETS.production.approvalEnv];
  const mock = mockRuntime(env);
  assert.equal((await mock.run()).code, "BOUNDARY_APPROVAL");
  noCloudAccess(mock);
});

test("staging applies 008 once, runs rollback-only 009 and returns finite aggregate receipt", async () => {
  const mock = mockRuntime(), result = await mock.run();
  assert.equal(result.status, "accepted");
  assert.equal(mock.queries.filter((sql) => sql === artifacts.migrationSql).length, 1);
  assert.equal(mock.queries.filter((sql) => sql === artifacts.acceptanceSql).length, 1);
  assert.ok(mock.queries.indexOf(artifacts.migrationSql) < mock.queries.indexOf(artifacts.acceptanceSql));
  assert.ok(mock.queries.indexOf(artifacts.acceptanceSql) < mock.queries.indexOf("ROLLBACK"));
  assert.equal(mock.queries.includes("BEGIN"), false);
  assert.equal(mock.queries.includes("COMMIT"), false);
  assert.deepEqual(result.receipt.counts, counts);
  assert.equal(result.receiptSha256, sha256(JSON.stringify(result.receipt)));
  assert.equal(result.receipt.acceptanceRollback, true);
  assert.deepEqual(mock.calls.find(([name]) => name === "getOptions")[1], {
    instanceConnectionName: TARGETS.staging.instance, ipType: "PRIVATE", authType: "IAM" });
  const poolOptions = mock.calls.find(([name]) => name === "pool")[1];
  assert.equal(poolOptions.user, TARGETS.staging.sqlUser);
  assert.equal(poolOptions.database, TARGETS.staging.database);
  assert.equal(poolOptions.max, 1);
  assert.equal(poolOptions.password, undefined);
  assert.ok(mock.calls.findIndex(([name]) => name === "loadDriver") > mock.calls.findIndex(([name]) => name === "readFile"));
  const raw = JSON.stringify(result.receipt);
  validateStagingReceipt(raw, sha256(raw), now);
  cleanupWasComplete(mock);
});
test("production mock uses exact private IAM target and retains only receipt digests", async () => {
  const env = productionEnv(), mock = mockRuntime(env), result = await mock.run();
  assert.equal(result.status, "accepted");
  assert.equal(result.receipt.instance, TARGETS.production.instance);
  assert.equal(result.backupReceiptSha256, sha256(env.ACCQUI_REWARDS_ESSENTIAL_MAIL_PRODUCTION_BACKUP_RECEIPT_JSON));
  assert.equal(result.stagingReceiptSha256, env.ACCQUI_REWARDS_ESSENTIAL_MAIL_STAGING_RECEIPT_SHA256);
  assert.equal(result.backupId, undefined);
  cleanupWasComplete(mock);
});
test("backup age is rechecked after network/catalog preflight and before mutation", async () => {
  let clockCalls = 0;
  const mock = mockRuntime(productionEnv(), { now: () => clockCalls++ === 0 ? now : now + BACKUP_MAX_AGE_MS });
  assert.equal((await mock.run()).code, "BACKUP_RECEIPT_INVALID");
  assert.equal(mock.queries.includes(artifacts.migrationSql), false);
  cleanupWasComplete(mock);
});
test("staging receipt age is rechecked immediately before production mutation", async () => {
  let clockCalls = 0;
  const mock = mockRuntime(productionEnv(), { now: () => clockCalls++ === 0 ? now : now + STAGING_MAX_AGE_MS });
  assert.equal((await mock.run()).code, "STAGING_RECEIPT_INVALID");
  assert.equal(mock.queries.includes(artifacts.migrationSql), false);
  cleanupWasComplete(mock);
});
test("actual runtime SA mismatch refuses before connector import", async () => {
  const mock = mockRuntime(boundaryEnv(), { identity: TARGETS.production.serviceAccount });
  assert.equal((await mock.run()).code, "RUNTIME_IDENTITY_MISMATCH");
  assert.equal(mock.calls.some(([name]) => name === "loadDriver"), false);
  assert.equal(mock.queries.length, 0);
});
test("connection failure closes pool and connector without printing driver error", async () => {
  const mock = mockRuntime(boundaryEnv(), { connect: true }), result = await mock.run();
  assert.equal(result.code, "RUN_FAILED");
  assert.doesNotMatch(JSON.stringify(result), /sensitive/u);
  assert.deepEqual(mock.calls.filter(([name]) => ["end", "close"].includes(name)), [["end"], ["close"]]);
});

for (const [name, sql, row, code] of [
  ["wrong DB identity", QUERIES.identity, { database: "postgres", session_user: TARGETS.staging.sqlUser, current_user: TARGETS.staging.sqlUser, least_privilege: true }, "DATABASE_IDENTITY_MISMATCH"],
  ["SET ROLE identity", QUERIES.identity, { database: "accqui_platform", session_user: TARGETS.staging.sqlUser, current_user: "postgres", least_privilege: true }, "DATABASE_IDENTITY_MISMATCH"],
  ["privileged identity", QUERIES.identity, { database: "accqui_platform", session_user: TARGETS.staging.sqlUser, current_user: TARGETS.staging.sqlUser, least_privilege: false }, "DATABASE_IDENTITY_MISMATCH"],
  ["partial foundation", QUERIES.foundation, { schema_exists: true, registry_exists: false, foundation_tables: 5, owners_match: true }, "FOUNDATION_INVALID"],
  ["missing shared table", QUERIES.foundation, { schema_exists: true, registry_exists: true, foundation_tables: 4, owners_match: true }, "FOUNDATION_INVALID"],
  ["wrong scoped owner", QUERIES.foundation, { schema_exists: true, registry_exists: true, foundation_tables: 5, owners_match: false }, "FOUNDATION_INVALID"],
  ["orphaned companion relation", QUERIES.objects, { relations: 1, routines: 0 }, "PARTIAL_STATE"],
  ["orphaned routine", QUERIES.objects, { relations: 0, routines: 1 }, "PARTIAL_STATE"],
]) test(`refuses ${name} before mutation`, async () => {
  const mock = mockRuntime(boundaryEnv(), { query: (query) => query === sql ? { rows: [row] } : undefined });
  const result = await mock.run();
  assert.equal(result.code, code);
  assert.equal(result.migrationOutcome, "not_started");
  assert.equal(mock.queries.includes(artifacts.migrationSql), false);
  assert.equal(mock.queries.includes(artifacts.acceptanceSql), false);
  assert.ok(mock.calls.some(([name]) => name === "release"));
});
test("concurrent job refuses without unlocking another session's lock", async () => {
  const mock = mockRuntime(boundaryEnv(), { query: (sql) => sql === QUERIES.lock ? { rows: [{ locked: false }] } : undefined });
  assert.equal((await mock.run()).code, "CONCURRENT_RUN");
  assert.equal(mock.queries.includes(QUERIES.unlock), false);
  assert.equal(mock.queries.includes(artifacts.migrationSql), false);
});
test("prior 008 cannot be replayed, repaired or silently accepted", async () => {
  const prior = [...keys, MIGRATION_KEY];
  const env = { ...boundaryEnv(), [TARGETS.staging.registryEnv]: registryDigest(prior) };
  const mock = mockRuntime(env, { query: (sql) => sql === QUERIES.registry ? { rows: prior.map((migration_key) => ({ migration_key })) } : undefined });
  assert.equal((await mock.run()).code, "MIGRATION_ALREADY_APPLIED");
  assert.equal(mock.queries.includes(artifacts.migrationSql), false);
  assert.equal(mock.queries.includes(artifacts.acceptanceSql), false);
  cleanupWasComplete(mock);
});
test("registry drift against operator pin prevents mutation", async () => {
  const mock = mockRuntime(boundaryEnv(), { query: (sql) => sql === QUERIES.registry
    ? { rows: [...keys, "platform/other_contract"].map((migration_key) => ({ migration_key })) } : undefined });
  assert.equal((await mock.run()).code, "REGISTRY_MISMATCH");
  assert.equal(mock.queries.includes(artifacts.migrationSql), false);
  cleanupWasComplete(mock);
});
test("transport loss during 008 is unknown and never automatically retried", async () => {
  const mock = mockRuntime(boundaryEnv(), { query: (sql) => { if (sql === artifacts.migrationSql) throw new Error("secret@example.invalid RAW SQL provider error"); } });
  const result = await mock.run();
  assert.equal(result.code, "RUN_FAILED");
  assert.equal(result.migrationOutcome, "unknown");
  assert.equal(result.classification, "apply_outcome_unknown_do_not_replay");
  assert.equal(mock.queries.filter((sql) => sql === artifacts.migrationSql).length, 1);
  assert.equal(mock.queries.includes(artifacts.acceptanceSql), false);
  assert.doesNotMatch(JSON.stringify(result), /secret|@|RAW|provider/u);
  cleanupWasComplete(mock);
});
test("009 failure rolls back fixtures, reports committed 008 and never replays", async () => {
  const mock = mockRuntime(boundaryEnv(), { query: (sql) => { if (sql === artifacts.acceptanceSql) throw new Error("recipient payload and RAW SQL must not echo"); } });
  const result = await mock.run();
  assert.equal(result.migrationOutcome, "applied");
  assert.equal(result.classification, "applied_008_verification_failed_do_not_replay");
  assert.equal(result.phase, "accept_009_rollback");
  assert.equal(mock.queries.filter((sql) => sql === artifacts.acceptanceSql).length, 1);
  assert.equal(mock.queries.filter((sql) => sql === artifacts.migrationSql).length, 1);
  assert.equal(mock.queries[mock.queries.indexOf(artifacts.acceptanceSql) + 1], "ROLLBACK");
  assert.doesNotMatch(JSON.stringify(result), /recipient|payload|RAW/u);
  cleanupWasComplete(mock);
});
test("post-apply registry drift is refused before acceptance", async () => {
  const mock = mockRuntime(boundaryEnv(), { query: (sql, state) => sql === QUERIES.registry && state.applied
    ? { rows: [...keys, MIGRATION_KEY, "platform/unexpected"].map((migration_key) => ({ migration_key })) } : undefined });
  const result = await mock.run();
  assert.equal(result.code, "REGISTRY_MISMATCH");
  assert.equal(result.migrationOutcome, "applied");
  assert.equal(mock.queries.includes(artifacts.acceptanceSql), false);
  cleanupWasComplete(mock);
});
test("unexpected installed companion objects fail before acceptance", async () => {
  const mock = mockRuntime(boundaryEnv(), { query: (sql, state) => sql === QUERIES.objects && state.applied
    ? { rows: [{ relations: 6, routines: 4 }] } : undefined });
  const result = await mock.run();
  assert.equal(result.code, "MIGRATION_POSTCONDITION");
  assert.equal(result.migrationOutcome, "applied");
  assert.equal(mock.queries.includes(artifacts.acceptanceSql), false);
  cleanupWasComplete(mock);
});
test("no-backfill gate refuses nonempty companion or changed shared counts before acceptance", async () => {
  for (const change of [{ bindings: 1 }, { outbox: counts.outbox + 1 }]) {
    const mock = mockRuntime(boundaryEnv(), { query: (sql) => sql === QUERIES.countsAfter ? { rows: [{ ...counts, ...change }] } : undefined });
    assert.equal((await mock.run()).code, "ACCEPTANCE_COUNTS_CHANGED");
    assert.equal(mock.queries.includes(artifacts.acceptanceSql), false);
    cleanupWasComplete(mock);
  }
});
test("acceptance counts must return to baseline after rollback", async () => {
  const mock = mockRuntime(boundaryEnv(), { query: (sql, state) => sql === QUERIES.countsAfter && state.queries.includes(artifacts.acceptanceSql)
    ? { rows: [{ ...counts, sends: counts.sends + 1 }] } : undefined });
  const result = await mock.run();
  assert.equal(result.code, "ACCEPTANCE_COUNTS_CHANGED");
  assert.equal(result.phase, "verify_009");
  cleanupWasComplete(mock);
});
test("unexpected result fields or unsafe count magnitudes never enter output", async () => {
  for (const change of [{ recipient: "private@example.invalid" }, { outbox: -1 }, { sends: Number.MAX_SAFE_INTEGER + 1 }, { bindings: "0" }]) {
    const mock = mockRuntime(boundaryEnv(), { query: (sql) => sql === QUERIES.countsBefore ? { rows: [{ ...counts, ...change }] } : undefined });
    const result = await mock.run();
    assert.equal(result.code, "ACCEPTANCE_RESULT_INVALID");
    assert.doesNotMatch(JSON.stringify(result), /private|recipient|@/u);
    cleanupWasComplete(mock);
  }
});
test("cleanup failure cannot return a successful staging receipt", async () => {
  const mock = mockRuntime(boundaryEnv(), { close: true }), result = await mock.run();
  assert.equal(result.status, "failed");
  assert.equal(result.migrationOutcome, "applied");
  assert.equal(result.receipt, undefined);
  assert.doesNotMatch(JSON.stringify(result), /sensitive/u);
});
test("unlock failure cannot return a successful receipt", async () => {
  const mock = mockRuntime(boundaryEnv(), { query: (sql) => sql === QUERIES.unlock ? { rows: [{ unlocked: false }] } : undefined });
  const result = await mock.run();
  assert.equal(result.status, "failed");
  assert.equal(result.code, "LOCK_RELEASE_FAILED");
  assert.equal(result.receipt, undefined);
  cleanupWasComplete(mock);
});
test("classification ignores arbitrary SQLSTATE, message, stack and forged codes", () => {
  assert.equal(classifyError(new Error("raw private SQL")), "RUN_FAILED");
  assert.equal(classifyError({ code: "MIGRATION_ALREADY_APPLIED", message: "raw" }), "RUN_FAILED");
  assert.equal(classifyError({ code: "42501", detail: "private" }), "RUN_FAILED");
  assert.equal(classifyError(new RewardsEssentialMailMigrationError("unbounded private text")), "RUN_FAILED");
});

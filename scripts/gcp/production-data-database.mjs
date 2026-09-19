#!/usr/bin/env node

/**
 * Production PostgreSQL copy orchestration for the Supabase exit.
 *
 * The script is a dry-run plan unless an explicit mutating phase is selected.
 * Mutating phases require the exact production-data acknowledgement. The final
 * export additionally requires the application write freeze. Command output is
 * never forwarded because PostgreSQL diagnostics may contain row values.
 *
 * The "final delta" is intentionally a complete post-freeze replacement
 * snapshot, not a generic row-level merge. Restoring one complete snapshot into
 * an empty production database avoids missed deletes and tables without stable
 * primary keys.
 */

import {
  appendFile,
  chmod,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import {
  PRODUCTION_TARGET,
  createCommandRunner,
  printSafeJson,
  requireFrozenWrites,
  requireProductionDataAcknowledgement,
  runQuietly,
  safeErrorCode,
  sha256File,
  sha256Text,
} from "./production-data-common.mjs";
import { buildCloudSqlProductionBundle } from "./production-cloudsql-package.mjs";
import {
  SQL_TRANSFORM_POLICY_VERSION,
  transformSupabaseDataDump,
  transformSupabaseSchemaDump,
} from "./production-sql-transform.mjs";

const ROOT = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const RECONCILIATION_BUILDER = join(
  ROOT,
  "scripts/gcp/build-cloudsql-reconciliation.mjs",
);
const ARTIFACT_FILES = Object.freeze({
  schema: "source-schema.sql",
  deferredSchema: "source-schema-deferred.sql",
  data: "source-data.sql",
  counts: "source-counts.ndjson",
  transformation: "source-transform-report.json",
  bundle: "production-bundle.sql",
  reconciliation: "production-reconciliation.sql",
  manifest: "production-data-manifest.json",
});

const COUNT_QUERY = String.raw`
SELECT format(
  'SELECT json_build_object(''table'', %L, ''rows'', count(*))::text FROM public.%I;',
  tablename,
  tablename
)
FROM pg_catalog.pg_tables
WHERE schemaname = 'public'
ORDER BY tablename
\gexec
`;

const TARGET_EMPTY_QUERY = String.raw`
SELECT json_build_object(
  'database', current_database(),
  'publicTables', (
    SELECT count(*) FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  )
)::text;
`;

const TARGET_RECONCILIATION_QUERY = String.raw`
SELECT json_build_object(
  'database', current_database(),
  'tables', (SELECT count(*) FROM migration_control.table_reconciliation),
  'rows', (
    SELECT coalesce(sum(target_rows), 0)
    FROM migration_control.table_reconciliation
  ),
  'tableMismatches', (
    SELECT count(*) FROM migration_control.table_reconciliation WHERE NOT matched
  ),
  'summaryChecks', (
    SELECT count(*) FROM migration_control.summary_reconciliation
  ),
  'summaryMismatches', (
    SELECT count(*) FROM migration_control.summary_reconciliation WHERE NOT matched
  )
)::text;
`;

function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      phase: { type: "string", default: "plan" },
      "output-dir": { type: "string" },
      identities: { type: "string" },
      buckets: { type: "string" },
      "package-dir": { type: "string" },
    },
    strict: true,
  });
  return values;
}

export function databasePlan() {
  return {
    ok: true,
    dryRun: true,
    target: {
      projectId: PRODUCTION_TARGET.projectId,
      region: PRODUCTION_TARGET.region,
      instance: PRODUCTION_TARGET.instance,
      database: PRODUCTION_TARGET.database,
    },
    phases: [
      "baseline-export",
      "final-delta-export-after-write-freeze",
      "restore-final-snapshot-into-empty-target",
      "exact-count-and-schema-reconciliation",
    ],
    sourceRowsIncludedInOutput: false,
  };
}

export function normalizeCountOutput(output) {
  const rows = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        throw new Error("source_count_output_invalid");
      }
      if (
        typeof parsed.table !== "string" ||
        !/^[a-z_][a-z0-9_$]{0,62}$/.test(parsed.table) ||
        !Number.isSafeInteger(Number(parsed.rows)) ||
        Number(parsed.rows) < 0
      ) {
        throw new Error("source_count_output_invalid");
      }
      return { table: parsed.table, rows: Number(parsed.rows) };
    });

  if (rows.length === 0) throw new Error("source_count_output_empty");
  rows.sort((left, right) => left.table.localeCompare(right.table));
  if (new Set(rows.map(({ table }) => table)).size !== rows.length) {
    throw new Error("source_count_output_duplicate");
  }
  return rows;
}

async function preparePrivateDirectory(path) {
  if (!path || !isAbsolute(path)) throw new Error("absolute_output_directory_required");
  await mkdir(path, { recursive: true, mode: 0o700 });
  const details = await lstat(path);
  if (!details.isDirectory() || details.isSymbolicLink()) {
    throw new Error("unsafe_output_directory");
  }
  await chmod(path, 0o700);
}

async function refuseExistingArtifacts(directory) {
  for (const name of Object.values(ARTIFACT_FILES)) {
    try {
      await lstat(join(directory, name));
      throw new Error("production_artifact_already_exists");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  if ((await readdir(directory)).some((name) => name.startsWith(".database-package-"))) {
    throw new Error("stale_private_workspace_present");
  }
}

async function requirePrivateRegularFile(path) {
  if (!path || !isAbsolute(path)) {
    throw new Error("sealed_projection_input_invalid");
  }
  const details = await lstat(path);
  if (
    !details.isFile() ||
    details.isSymbolicLink() ||
    (details.mode & 0o077) !== 0
  ) {
    throw new Error("sealed_projection_input_invalid");
  }
}

function databaseEnvironment(databaseUrl, env) {
  if (!databaseUrl?.trim()) throw new Error("database_connection_required");
  return {
    ...env,
    PGDATABASE: databaseUrl,
    PGCONNECT_TIMEOUT: "15",
    PGOPTIONS: "-c statement_timeout=0 -c lock_timeout=10000",
  };
}

function runDatabaseCommand({ runner, command, args, input, env, failureCode }) {
  return runQuietly(
    runner,
    command,
    args,
    { env, input, timeout: 30 * 60 * 1_000 },
    failureCode,
  );
}

function packageComponents({
  phase,
  files,
  identityProjectionSha256,
  bucketProjectionSha256,
}) {
  return {
    phase,
    policyVersion: SQL_TRANSFORM_POLICY_VERSION,
    schema: files.schema.sha256,
    deferredSchema: files.deferredSchema.sha256,
    data: files.data.sha256,
    counts: files.counts.sha256,
    transformation: files.transformation.sha256,
    identityProjection: identityProjectionSha256,
    bucketProjection: bucketProjectionSha256,
  };
}

async function sealedFiles(directory) {
  const files = {};
  for (const [kind, name] of Object.entries(ARTIFACT_FILES)) {
    if (kind === "manifest") continue;
    const path = join(directory, name);
    const details = await lstat(path);
    if (
      !details.isFile() ||
      details.isSymbolicLink() ||
      (details.mode & 0o077) !== 0
    ) {
      throw new Error("production_artifact_unsafe");
    }
    files[kind] = {
      file: name,
      bytes: details.size,
      sha256: await sha256File(path),
    };
  }
  return files;
}

async function buildManifest({
  directory,
  phase,
  counts,
  identityProjectionSha256,
  bucketProjectionSha256,
}) {
  const files = await sealedFiles(directory);
  const components = packageComponents({
    phase,
    files,
    identityProjectionSha256,
    bucketProjectionSha256,
  });
  return {
    version: 2,
    phase,
    snapshotMode:
      phase === "final-delta-export"
        ? "full-replacement-post-freeze"
        : "full-baseline-rehearsal",
    generatedAt: new Date().toISOString(),
    packageId: sha256Text(JSON.stringify(components)),
    transformPolicyVersion: SQL_TRANSFORM_POLICY_VERSION,
    sealedInputs: {
      identityProjectionSha256,
      bucketProjectionSha256,
    },
    target: {
      projectId: PRODUCTION_TARGET.projectId,
      instance: PRODUCTION_TARGET.instance,
      database: PRODUCTION_TARGET.database,
    },
    publicTables: counts.length,
    publicRows: counts.reduce((total, item) => total + item.rows, 0),
    containsRowData: true,
    outputMayPrintRowData: false,
    files,
  };
}

async function appendProductionImportMetadata(bundlePath, phase, counts, packageId) {
  const rowCount = counts.reduce((total, item) => total + item.rows, 0);
  const metadata = String.raw`

\set ON_ERROR_STOP on
BEGIN;
CREATE SCHEMA IF NOT EXISTS migration_control;
DELETE FROM migration_control.rehearsals
WHERE id = '2026-09-17-initial';
CREATE TABLE IF NOT EXISTS migration_control.production_imports (
  import_kind text PRIMARY KEY,
  package_id text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  public_table_count integer NOT NULL,
  public_row_count bigint NOT NULL,
  source_writes_frozen boolean NOT NULL
);
INSERT INTO migration_control.production_imports (
  import_kind, package_id, public_table_count, public_row_count, source_writes_frozen
) VALUES (
  '${phase}', '${packageId}', ${counts.length}, ${rowCount}, ${phase === "final-delta-export"}
) ON CONFLICT (import_kind) DO UPDATE SET
  package_id = excluded.package_id,
  imported_at = excluded.imported_at,
  public_table_count = excluded.public_table_count,
  public_row_count = excluded.public_row_count,
  source_writes_frozen = excluded.source_writes_frozen;
COMMIT;
`;
  await appendFile(bundlePath, metadata, { mode: 0o600 });
}

export async function exportDatabasePackage({
  phase,
  outputDirectory,
  identitiesPath,
  bucketsPath,
  env = process.env,
  runner = createCommandRunner(),
}) {
  if (phase !== "baseline-export" && phase !== "final-delta-export") {
    throw new Error("database_export_phase_invalid");
  }
  requireProductionDataAcknowledgement(env);
  if (phase === "final-delta-export") requireFrozenWrites(env);
  if (!identitiesPath || !bucketsPath) {
    throw new Error("sealed_projection_inputs_required");
  }

  await preparePrivateDirectory(outputDirectory);
  await refuseExistingArtifacts(outputDirectory);
  await Promise.all([
    requirePrivateRegularFile(identitiesPath),
    requirePrivateRegularFile(bucketsPath),
  ]);

  const sourceEnv = databaseEnvironment(env.ACCQUI_SOURCE_DATABASE_URL, env);
  const workspace = await mkdtemp(join(outputDirectory, ".database-package-"));
  await chmod(workspace, 0o700);
  try {
    const rawSchemaPath = join(workspace, "raw-schema.sql");
    const rawDataPath = join(workspace, "raw-data.sql");
    const schemaPath = join(workspace, ARTIFACT_FILES.schema);
    const deferredSchemaPath = join(
      workspace,
      ARTIFACT_FILES.deferredSchema,
    );
    const dataPath = join(workspace, ARTIFACT_FILES.data);
    const countsPath = join(workspace, ARTIFACT_FILES.counts);
    const transformationPath = join(
      workspace,
      ARTIFACT_FILES.transformation,
    );
    const bundlePath = join(workspace, ARTIFACT_FILES.bundle);
    const reconciliationPath = join(
      workspace,
      ARTIFACT_FILES.reconciliation,
    );

    runDatabaseCommand({
      runner,
      command: "pg_dump",
      args: [
        "--schema=public",
        "--schema-only",
        "--no-owner",
        "--no-privileges",
        "--quote-all-identifiers",
        `--file=${rawSchemaPath}`,
      ],
      env: sourceEnv,
      failureCode: "source_schema_export_failed",
    });
    runDatabaseCommand({
      runner,
      command: "pg_dump",
      args: [
        "--schema=public",
        "--data-only",
        "--inserts",
        "--no-owner",
        "--no-privileges",
        "--quote-all-identifiers",
        `--file=${rawDataPath}`,
      ],
      env: sourceEnv,
      failureCode: "source_data_export_failed",
    });
    await Promise.all([
      chmod(rawSchemaPath, 0o600),
      chmod(rawDataPath, 0o600),
    ]);

    const [schemaTransformation, dataTransformation] = await Promise.all([
      transformSupabaseSchemaDump({
        inputPath: rawSchemaPath,
        outputPath: schemaPath,
        deferredPath: deferredSchemaPath,
      }),
      transformSupabaseDataDump({ inputPath: rawDataPath, outputPath: dataPath }),
    ]);
    const transformation = {
      version: 1,
      policyVersion: SQL_TRANSFORM_POLICY_VERSION,
      schema: schemaTransformation,
      data: dataTransformation,
    };
    await writeFile(
      transformationPath,
      `${JSON.stringify(transformation, null, 2)}\n`,
      { mode: 0o600 },
    );

    const countOutput = runDatabaseCommand({
      runner,
      command: "psql",
      args: ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
      input: COUNT_QUERY,
      env: sourceEnv,
      failureCode: "source_count_export_failed",
    });
    const counts = normalizeCountOutput(countOutput);
    await writeFile(
      countsPath,
      `${counts.map((item) => JSON.stringify(item)).join("\n")}\n`,
      { mode: 0o600 },
    );

    const [identityProjectionSha256, bucketProjectionSha256] = await Promise.all([
      sha256File(identitiesPath),
      sha256File(bucketsPath),
    ]);

    await buildCloudSqlProductionBundle({
      schemaPath,
      deferredSchemaPath,
      dataPath,
      identitiesPath,
      bucketsPath,
      outputPath: bundlePath,
    });

    runDatabaseCommand({
      runner,
      command: process.execPath,
      args: [
        RECONCILIATION_BUILDER,
        "--counts",
        countsPath,
        "--database",
        PRODUCTION_TARGET.database,
        "--output",
        reconciliationPath,
      ],
      env,
      failureCode: "production_reconciliation_build_failed",
    });
    await chmod(reconciliationPath, 0o600);

    const preMetadataFiles = await sealedFiles(workspace);
    const packageId = sha256Text(
      JSON.stringify(
        packageComponents({
          phase,
          files: preMetadataFiles,
          identityProjectionSha256,
          bucketProjectionSha256,
        }),
      ),
    );
    await appendProductionImportMetadata(bundlePath, phase, counts, packageId);

    const manifest = await buildManifest({
      directory: workspace,
      phase,
      counts,
      identityProjectionSha256,
      bucketProjectionSha256,
    });
    if (manifest.packageId !== packageId) {
      throw new Error("production_package_seal_invalid");
    }
    const manifestPath = join(workspace, ARTIFACT_FILES.manifest);
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {
      mode: 0o600,
    });

    for (const [kind, name] of Object.entries(ARTIFACT_FILES)) {
      if (kind === "manifest") continue;
      await rename(join(workspace, name), join(outputDirectory, name));
    }
    await rename(
      manifestPath,
      join(outputDirectory, ARTIFACT_FILES.manifest),
    );

    return {
      ok: true,
      phase,
      publicTables: manifest.publicTables,
      publicRows: manifest.publicRows,
      filesSealed: Object.keys(manifest.files).length,
      rowDataPrinted: false,
    };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

export async function verifyPackage(directory, { requireFinal = true } = {}) {
  const manifestPath = join(directory, ARTIFACT_FILES.manifest);
  let manifest;
  try {
    await requirePrivateRegularFile(manifestPath);
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    throw new Error("production_manifest_invalid");
  }
  if (
    manifest?.version !== 2 ||
    !/^[a-f0-9]{64}$/.test(manifest?.packageId ?? "") ||
    manifest?.transformPolicyVersion !== SQL_TRANSFORM_POLICY_VERSION ||
    !/^[a-f0-9]{64}$/.test(
      manifest?.sealedInputs?.identityProjectionSha256 ?? "",
    ) ||
    !/^[a-f0-9]{64}$/.test(
      manifest?.sealedInputs?.bucketProjectionSha256 ?? "",
    ) ||
    manifest?.target?.projectId !== PRODUCTION_TARGET.projectId ||
    manifest?.target?.instance !== PRODUCTION_TARGET.instance ||
    manifest?.target?.database !== PRODUCTION_TARGET.database ||
    (requireFinal &&
      (manifest.phase !== "final-delta-export" ||
        manifest.snapshotMode !== "full-replacement-post-freeze"))
  ) {
    throw new Error("production_manifest_target_invalid");
  }

  for (const [kind, sealed] of Object.entries(manifest.files ?? {})) {
    if (!ARTIFACT_FILES[kind] || sealed.file !== ARTIFACT_FILES[kind]) {
      throw new Error("production_manifest_file_invalid");
    }
    const path = join(directory, sealed.file);
    const details = await lstat(path);
    if (
      !details.isFile() ||
      details.isSymbolicLink() ||
      (details.mode & 0o077) !== 0 ||
      details.size !== sealed.bytes ||
      (await sha256File(path)) !== sealed.sha256
    ) {
      throw new Error("production_manifest_digest_mismatch");
    }
  }
  for (const required of [
    "schema",
    "deferredSchema",
    "data",
    "counts",
    "transformation",
    "bundle",
    "reconciliation",
  ]) {
    if (!manifest.files?.[required]) {
      throw new Error("production_manifest_file_missing");
    }
  }
  if (
    Object.keys(manifest.files).length !==
    Object.keys(ARTIFACT_FILES).length - 1
  ) {
    throw new Error("production_manifest_file_invalid");
  }
  const expectedPackageId = sha256Text(
    JSON.stringify(
      packageComponents({
        phase: manifest.phase,
        files: manifest.files,
        identityProjectionSha256:
          manifest.sealedInputs.identityProjectionSha256,
        bucketProjectionSha256:
          manifest.sealedInputs.bucketProjectionSha256,
      }),
    ),
  );
  if (expectedPackageId !== manifest.packageId) {
    throw new Error("production_manifest_package_id_mismatch");
  }

  let counts;
  try {
    counts = normalizeCountOutput(
      await readFile(join(directory, ARTIFACT_FILES.counts), "utf8"),
    );
  } catch {
    throw new Error("production_manifest_counts_invalid");
  }
  if (
    manifest.publicTables !== counts.length ||
    manifest.publicRows !==
      counts.reduce((total, item) => total + item.rows, 0)
  ) {
    throw new Error("production_manifest_counts_mismatch");
  }

  let transformation;
  try {
    transformation = JSON.parse(
      await readFile(join(directory, ARTIFACT_FILES.transformation), "utf8"),
    );
  } catch {
    throw new Error("production_transform_report_invalid");
  }
  const validDigest = (value) =>
    Number.isSafeInteger(value?.bytes) &&
    value.bytes >= 0 &&
    /^[a-f0-9]{64}$/.test(value?.sha256 ?? "");
  const validStatementCounts = (value) =>
    value &&
    ["kept", "rewritten", "deferred", "stripped"].every(
      (key) => Number.isSafeInteger(value[key]) && value[key] >= 0,
    );
  if (
    transformation?.version !== 1 ||
    transformation?.policyVersion !== SQL_TRANSFORM_POLICY_VERSION ||
    !validDigest(transformation?.schema?.input) ||
    !validDigest(transformation?.schema?.output) ||
    !validDigest(transformation?.schema?.deferred) ||
    !validDigest(transformation?.data?.input) ||
    !validDigest(transformation?.data?.output) ||
    !validStatementCounts(transformation?.schema?.statements) ||
    !validStatementCounts(transformation?.data?.statements) ||
    transformation?.schema?.output?.sha256 !== manifest.files.schema.sha256 ||
    transformation?.schema?.output?.bytes !== manifest.files.schema.bytes ||
    transformation?.schema?.deferred?.sha256 !==
      manifest.files.deferredSchema.sha256 ||
    transformation?.schema?.deferred?.bytes !==
      manifest.files.deferredSchema.bytes ||
    transformation?.data?.output?.sha256 !== manifest.files.data.sha256 ||
    transformation?.data?.output?.bytes !== manifest.files.data.bytes
  ) {
    throw new Error("production_transform_report_invalid");
  }
  return manifest;
}

function parseSingleJson(output, failureCode) {
  const lines = output.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length !== 1) throw new Error(failureCode);
  try {
    return JSON.parse(lines[0]);
  } catch {
    throw new Error(failureCode);
  }
}

export async function restoreAndVerifyDatabase({
  packageDirectory,
  env = process.env,
  runner = createCommandRunner(),
}) {
  requireProductionDataAcknowledgement(env);
  requireFrozenWrites(env);
  const manifest = await verifyPackage(packageDirectory, { requireFinal: true });
  const targetEnv = databaseEnvironment(env.ACCQUI_PRODUCTION_DATABASE_URL, env);

  const instanceOutput = runQuietly(
    runner,
    "gcloud",
    [
      "sql",
      "instances",
      "describe",
      PRODUCTION_TARGET.instance,
      `--project=${PRODUCTION_TARGET.projectId}`,
      "--format=json",
    ],
    { env, timeout: 30_000 },
    "production_instance_check_failed",
  );
  let instance;
  try {
    instance = JSON.parse(instanceOutput);
  } catch {
    throw new Error("production_instance_check_failed");
  }
  if (
    instance?.name !== PRODUCTION_TARGET.instance ||
    instance?.state !== "RUNNABLE" ||
    instance?.databaseVersion !== "POSTGRES_17" ||
    instance?.region !== PRODUCTION_TARGET.region ||
    instance?.settings?.availabilityType !== "REGIONAL" ||
    instance?.settings?.deletionProtectionEnabled !== true ||
    instance?.settings?.ipConfiguration?.ipv4Enabled !== false ||
    instance?.settings?.ipConfiguration?.sslMode !== "ENCRYPTED_ONLY" ||
    instance?.settings?.ipConfiguration?.privateNetwork !==
      `projects/${PRODUCTION_TARGET.projectId}/global/networks/accqui-rewards-production`
  ) {
    throw new Error("production_instance_not_ready");
  }

  const emptyOutput = runDatabaseCommand({
    runner,
    command: "psql",
    args: ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
    input: TARGET_EMPTY_QUERY,
    env: targetEnv,
    failureCode: "production_target_precheck_failed",
  });
  const empty = parseSingleJson(emptyOutput, "production_target_precheck_invalid");
  if (empty.database !== PRODUCTION_TARGET.database) {
    throw new Error("production_target_not_empty");
  }

  let restoreRequired = Number(empty.publicTables) === 0;
  if (!restoreRequired) {
    const resumeResult = runner(
      "psql",
      [
        "-X",
        "-q",
        "-A",
        "-t",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        "SELECT package_id FROM migration_control.production_imports WHERE import_kind = 'final-delta-export'",
      ],
      { env: targetEnv, timeout: 30_000 },
    );
    const installedPackageId =
      resumeResult?.status === 0 ? resumeResult.stdout?.trim() : "";
    if (installedPackageId !== manifest.packageId) {
      throw new Error("production_target_not_empty");
    }
  }

  if (restoreRequired) {
    runDatabaseCommand({
      runner,
      command: "psql",
      args: [
        "-X",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
        "--file",
        join(packageDirectory, ARTIFACT_FILES.bundle),
      ],
      env: targetEnv,
      failureCode: "production_restore_failed",
    });
    restoreRequired = false;
  }
  runDatabaseCommand({
    runner,
    command: "psql",
    args: [
      "-X",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      "--file",
      join(packageDirectory, ARTIFACT_FILES.reconciliation),
    ],
    env: targetEnv,
    failureCode: "production_reconciliation_failed",
  });

  const reconciliationOutput = runDatabaseCommand({
    runner,
    command: "psql",
    args: ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
    input: TARGET_RECONCILIATION_QUERY,
    env: targetEnv,
    failureCode: "production_reconciliation_summary_failed",
  });
  const reconciliation = parseSingleJson(
    reconciliationOutput,
    "production_reconciliation_summary_invalid",
  );
  if (
    reconciliation.database !== PRODUCTION_TARGET.database ||
    Number(reconciliation.tables) !== manifest.publicTables ||
    Number(reconciliation.rows) !== manifest.publicRows ||
    Number(reconciliation.tableMismatches) !== 0 ||
    Number(reconciliation.summaryMismatches) !== 0
  ) {
    throw new Error("production_reconciliation_mismatch");
  }

  return {
    ok: true,
    phase: "restore-verify",
    targetInstance: PRODUCTION_TARGET.instance,
    targetDatabase: PRODUCTION_TARGET.database,
    publicTables: Number(reconciliation.tables),
    publicRows: Number(reconciliation.rows),
    summaryChecks: Number(reconciliation.summaryChecks),
    mismatches: 0,
    resumedExistingPackage: !restoreRequired && Number(empty.publicTables) !== 0,
    rowDataPrinted: false,
  };
}

async function main() {
  const values = parseCli(process.argv.slice(2));
  if (values.phase === "plan") {
    printSafeJson(databasePlan());
    return;
  }
  if (values.phase === "baseline-export" || values.phase === "final-delta-export") {
    const result = await exportDatabasePackage({
      phase: values.phase,
      outputDirectory: values["output-dir"],
      identitiesPath: values.identities,
      bucketsPath: values.buckets,
    });
    printSafeJson(result);
    return;
  }
  if (values.phase === "restore-verify") {
    const result = await restoreAndVerifyDatabase({
      packageDirectory: values["package-dir"],
    });
    printSafeJson(result);
    return;
  }
  throw new Error("database_phase_invalid");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`${safeErrorCode(error)}\n`);
    process.exitCode = 1;
  });
}

export { ARTIFACT_FILES };

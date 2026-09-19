import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, writeFileSync } from "node:fs";
import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  ARTIFACT_FILES,
  databasePlan,
  exportDatabasePackage,
  normalizeCountOutput,
  restoreAndVerifyDatabase,
  verifyPackage,
} from "../../scripts/gcp/production-data-database.mjs";
import {
  PRODUCTION_DATA_ACKNOWLEDGEMENT,
  requireFrozenWrites,
  requireProductionDataAcknowledgement,
  runQuietly,
} from "../../scripts/gcp/production-data-common.mjs";
import { SQL_TRANSFORM_POLICY_VERSION } from "../../scripts/gcp/production-sql-transform.mjs";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

test("database orchestration is a non-mutating plan by default", () => {
  const plan = databasePlan();
  assert.equal(plan.dryRun, true);
  assert.equal(plan.target.instance, "accqui-platform-production");
  assert.equal(plan.target.database, "accqui_platform");
  assert.equal(plan.sourceRowsIncludedInOutput, false);
});

test("mutating operations require the exact acknowledgement", () => {
  assert.throws(
    () => requireProductionDataAcknowledgement({}),
    /production_data_acknowledgement_required/,
  );
  assert.throws(
    () =>
      requireProductionDataAcknowledgement({
        ACCQUI_PRODUCTION_DATA_ACK: "yes",
      }),
    /production_data_acknowledgement_required/,
  );
  assert.doesNotThrow(() =>
    requireProductionDataAcknowledgement({
      ACCQUI_PRODUCTION_DATA_ACK: PRODUCTION_DATA_ACKNOWLEDGEMENT,
    }),
  );
});

test("export refuses before touching disk or invoking a command without acknowledgement", async () => {
  let commands = 0;
  await assert.rejects(
    exportDatabasePackage({
      phase: "baseline-export",
      outputDirectory: "/does/not/matter",
      identitiesPath: "/sealed/identities",
      bucketsPath: "/sealed/buckets",
      env: {},
      runner: () => {
        commands += 1;
        return { status: 0, stdout: "" };
      },
    }),
    /production_data_acknowledgement_required/,
  );
  assert.equal(commands, 0);
});

test("export refuses symlinked sealed projections before invoking database commands", async () => {
  const directory = await mkdtemp(join(tmpdir(), "accqui-projection-symlink-"));
  await chmod(directory, 0o700);
  const identities = join(directory, "identities.ndjson");
  const identitiesLink = join(directory, "identities-link.ndjson");
  const buckets = join(directory, "buckets.ndjson");
  await writeFile(identities, "{}\n", { mode: 0o600 });
  await writeFile(buckets, "{}\n", { mode: 0o600 });
  await symlink(identities, identitiesLink);
  let commands = 0;

  await assert.rejects(
    exportDatabasePackage({
      phase: "baseline-export",
      outputDirectory: join(directory, "package"),
      identitiesPath: identitiesLink,
      bucketsPath: buckets,
      env: {
        ACCQUI_PRODUCTION_DATA_ACK: PRODUCTION_DATA_ACKNOWLEDGEMENT,
        ACCQUI_SOURCE_DATABASE_URL: "postgresql://private.invalid/database",
      },
      runner: () => {
        commands += 1;
        return { status: 0, stdout: "" };
      },
    }),
    /sealed_projection_input_invalid/,
  );
  assert.equal(commands, 0);
});

test("final delta and restore require an explicit write freeze", () => {
  assert.throws(() => requireFrozenWrites({}), /platform_write_freeze_required/);
  assert.throws(
    () => requireFrozenWrites({ ACCQUI_PLATFORM_WRITES_FROZEN: "1" }),
    /platform_write_freeze_required/,
  );
  assert.doesNotThrow(() =>
    requireFrozenWrites({ ACCQUI_PLATFORM_WRITES_FROZEN: "true" }),
  );
});

test("source counts are exact aggregates and reject unsafe table values", () => {
  assert.deepEqual(
    normalizeCountOutput(
      '{"table":"profiles","rows":7}\n{"table":"applications","rows":"3"}\n',
    ),
    [
      { table: "applications", rows: 3 },
      { table: "profiles", rows: 7 },
    ],
  );
  assert.throws(
    () => normalizeCountOutput('{"table":"profiles;drop table x","rows":1}\n'),
    /source_count_output_invalid/,
  );
  assert.throws(
    () => normalizeCountOutput('{"table":"profiles","rows":1}\n{"table":"profiles","rows":1}\n'),
    /source_count_output_duplicate/,
  );
});

test("command failures suppress database diagnostics", () => {
  const privateRow = "person@example.invalid";
  const runner = () => ({
    status: 1,
    stdout: "",
    stderr: `failing row contains ${privateRow}`,
  });
  assert.throws(
    () => runQuietly(runner, "psql", [], {}, "production_restore_failed"),
    (error) =>
      error.message === "production_restore_failed" &&
      !error.message.includes(privateRow),
  );
});

async function createSealedPackage() {
  const directory = await mkdtemp(join(tmpdir(), "accqui-production-data-test-"));
  await chmod(directory, 0o700);
  const files = {};
  const contents = {};
  for (const kind of [
    "schema",
    "deferredSchema",
    "data",
    "counts",
    "bundle",
    "reconciliation",
  ]) {
    const name = ARTIFACT_FILES[kind];
    contents[kind] =
      kind === "counts"
        ? '{"table":"applications","rows":3}\n{"table":"profiles","rows":7}\n'
        : `${kind}\n`;
    await writeFile(join(directory, name), contents[kind], { mode: 0o600 });
    files[kind] = {
      file: name,
      bytes: Buffer.byteLength(contents[kind]),
      sha256: digest(contents[kind]),
    };
  }
  const transformation = {
    version: 1,
    policyVersion: SQL_TRANSFORM_POLICY_VERSION,
    schema: {
      input: { bytes: 8, sha256: digest("raw-schema") },
      output: {
        bytes: files.schema.bytes,
        sha256: files.schema.sha256,
      },
      deferred: {
        bytes: files.deferredSchema.bytes,
        sha256: files.deferredSchema.sha256,
      },
      statements: { kept: 1, rewritten: 0, deferred: 0, stripped: 0 },
      stripped: {},
    },
    data: {
      input: { bytes: 6, sha256: digest("raw-data") },
      output: { bytes: files.data.bytes, sha256: files.data.sha256 },
      statements: { kept: 1, rewritten: 0, deferred: 0, stripped: 0 },
      stripped: {},
    },
  };
  const transformationText = `${JSON.stringify(transformation, null, 2)}\n`;
  await writeFile(
    join(directory, ARTIFACT_FILES.transformation),
    transformationText,
    { mode: 0o600 },
  );
  files.transformation = {
    file: ARTIFACT_FILES.transformation,
    bytes: Buffer.byteLength(transformationText),
    sha256: digest(transformationText),
  };
  const identityProjectionSha256 = "a".repeat(64);
  const bucketProjectionSha256 = "b".repeat(64);
  const packageId = digest(
    JSON.stringify({
      phase: "final-delta-export",
      policyVersion: SQL_TRANSFORM_POLICY_VERSION,
      schema: files.schema.sha256,
      deferredSchema: files.deferredSchema.sha256,
      data: files.data.sha256,
      counts: files.counts.sha256,
      transformation: files.transformation.sha256,
      identityProjection: identityProjectionSha256,
      bucketProjection: bucketProjectionSha256,
    }),
  );
  const manifest = {
    version: 2,
    packageId,
    phase: "final-delta-export",
    snapshotMode: "full-replacement-post-freeze",
    transformPolicyVersion: SQL_TRANSFORM_POLICY_VERSION,
    sealedInputs: { identityProjectionSha256, bucketProjectionSha256 },
    target: {
      projectId: "accqui-rewards-production",
      instance: "accqui-platform-production",
      database: "accqui_platform",
    },
    publicTables: 2,
    publicRows: 10,
    files,
  };
  await writeFile(
    join(directory, ARTIFACT_FILES.manifest),
    JSON.stringify(manifest),
    { mode: 0o600 },
  );
  return directory;
}

test("direct export is transformed in private temporary files and sealed without raw artifacts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "accqui-production-export-"));
  await chmod(directory, 0o700);
  const identitiesPath = join(directory, "identities.ndjson");
  const bucketsPath = join(directory, "buckets.ndjson");
  const outputDirectory = join(directory, "package");
  await writeFile(
    identitiesPath,
    `${JSON.stringify({
      localId: "00000000-0000-4000-8000-000000000001",
      email: "fixture@example.invalid",
      disabled: false,
      createdAt: "1700000000000",
    })}\n`,
    { mode: 0o600 },
  );
  await writeFile(
    bucketsPath,
    `${JSON.stringify({
      id: "candidate-files",
      public: false,
      fileSizeLimit: 1024,
      allowedMimeTypes: ["application/pdf"],
    })}\n`,
    { mode: 0o600 },
  );
  await chmod(identitiesPath, 0o600);
  await chmod(bucketsPath, 0o600);

  const schemaFixture = await readFile(
    join(FIXTURES, "supabase-direct-schema.sql"),
    "utf8",
  );
  const dataFixture = await readFile(
    join(FIXTURES, "supabase-direct-data.sql"),
    "utf8",
  );
  const calls = [];
  const runner = (command, args, options = {}) => {
    calls.push({ command, args, input: options.input });
    if (command === "pg_dump") {
      const output = args.find((value) => value.startsWith("--file=")).slice(7);
      writeFileSync(
        output,
        args.includes("--schema-only") ? schemaFixture : dataFixture,
        { mode: 0o600 },
      );
      chmodSync(output, 0o600);
      return { status: 0, stdout: "", stderr: "" };
    }
    if (command === "psql") {
      return {
        status: 0,
        stdout: '{"table":"profiles","rows":1}\n',
        stderr: "",
      };
    }
    if (command === process.execPath) {
      const output = args[args.indexOf("--output") + 1];
      writeFileSync(output, "reconciliation\n", { mode: 0o600 });
      chmodSync(output, 0o600);
      return { status: 0, stdout: "", stderr: "" };
    }
    return { status: 1, stdout: "", stderr: "unexpected command" };
  };

  const result = await exportDatabasePackage({
    phase: "baseline-export",
    outputDirectory,
    identitiesPath,
    bucketsPath,
    env: {
      ACCQUI_PRODUCTION_DATA_ACK: PRODUCTION_DATA_ACKNOWLEDGEMENT,
      ACCQUI_SOURCE_DATABASE_URL:
        "postgresql://private-user:private-password@example.invalid/database",
    },
    runner,
  });
  assert.equal(result.ok, true);
  assert.equal(result.filesSealed, 7);

  const manifest = await verifyPackage(outputDirectory, { requireFinal: false });
  assert.equal(manifest.version, 2);
  assert.equal(manifest.transformPolicyVersion, SQL_TRANSFORM_POLICY_VERSION);
  const schema = await readFile(join(outputDirectory, ARTIFACT_FILES.schema), "utf8");
  const deferred = await readFile(
    join(outputDirectory, ARTIFACT_FILES.deferredSchema),
    "utf8",
  );
  const bundle = await readFile(join(outputDirectory, ARTIFACT_FILES.bundle), "utf8");
  assert.doesNotMatch(schema, /OWNER TO postgres/i);
  assert.doesNotMatch(schema, /ALTER DEFAULT PRIVILEGES FOR ROLE postgres/i);
  assert.match(deferred, /REFERENCES "app_identity"\."users"/);
  assert.match(bundle, /CREATE POLICY "profiles_read_own"/);
  assert.match(bundle, /CREATE TRIGGER "profiles_fixture_trigger"/);
  assert.equal(
    calls.some(({ args }) =>
      args.some((value) => value.includes("private-password")),
    ),
    false,
  );
  assert.equal(
    (await readdir(outputDirectory)).some((name) => name.startsWith(".database-package-")),
    false,
  );
  assert.equal((await readdir(outputDirectory)).includes("raw-schema.sql"), false);
  assert.equal((await readdir(outputDirectory)).includes("raw-data.sql"), false);
});

test("sealed final package verifies exact target and every digest", async () => {
  const directory = await createSealedPackage();
  assert.equal((await verifyPackage(directory)).publicRows, 10);

  await writeFile(join(directory, ARTIFACT_FILES.bundle), "tampered\n");
  await assert.rejects(
    verifyPackage(directory),
    /production_manifest_digest_mismatch/,
  );
  assert.equal(
    (await readFile(join(directory, ARTIFACT_FILES.manifest), "utf8")).includes(
      "person@example.invalid",
    ),
    false,
  );
});

test("sealed package rejects manifest totals that disagree with the count artifact", async () => {
  const directory = await createSealedPackage();
  const manifestPath = join(directory, ARTIFACT_FILES.manifest);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.publicRows = 11;
  await writeFile(manifestPath, JSON.stringify(manifest), { mode: 0o600 });
  await assert.rejects(
    verifyPackage(directory),
    /production_manifest_counts_mismatch/,
  );
});

test("restore targets only the production instance and keeps URLs out of argv", async () => {
  const directory = await createSealedPackage();
  const databaseUrl = "postgresql://private-user:private-secret@127.0.0.1/accqui_platform";
  const calls = [];
  const runner = (command, args, options = {}) => {
    calls.push({ command, args, input: options.input });
    if (command === "gcloud") {
      return {
        status: 0,
        stdout: JSON.stringify({
          name: "accqui-platform-production",
          state: "RUNNABLE",
          databaseVersion: "POSTGRES_17",
          region: "europe-west2",
          settings: {
            availabilityType: "REGIONAL",
            deletionProtectionEnabled: true,
            ipConfiguration: {
              ipv4Enabled: false,
              sslMode: "ENCRYPTED_ONLY",
              privateNetwork:
                "projects/accqui-rewards-production/global/networks/accqui-rewards-production",
            },
          },
        }),
      };
    }
    if (options.input?.includes("publicTables")) {
      return {
        status: 0,
        stdout: '{"database":"accqui_platform","publicTables":0}\n',
      };
    }
    if (options.input?.includes("tableMismatches")) {
      return {
        status: 0,
        stdout:
          '{"database":"accqui_platform","tables":2,"rows":10,"tableMismatches":0,"summaryChecks":8,"summaryMismatches":0}\n',
      };
    }
    return { status: 0, stdout: "" };
  };

  const result = await restoreAndVerifyDatabase({
    packageDirectory: directory,
    env: {
      ACCQUI_PRODUCTION_DATA_ACK: PRODUCTION_DATA_ACKNOWLEDGEMENT,
      ACCQUI_PLATFORM_WRITES_FROZEN: "true",
      ACCQUI_PRODUCTION_DATABASE_URL: databaseUrl,
    },
    runner,
  });
  assert.equal(result.ok, true);
  assert.equal(result.mismatches, 0);
  assert.equal(
    calls.some(({ args }) => JSON.stringify(args).includes(databaseUrl)),
    false,
  );
  assert.equal(
    calls.some(
      ({ command, args }) =>
        command === "gcloud" && args.includes("accqui-platform-production"),
    ),
    true,
  );
});

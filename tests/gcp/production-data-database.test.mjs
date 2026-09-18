import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const files = {};
  for (const kind of ["schema", "data", "counts", "bundle", "reconciliation"]) {
    const name = ARTIFACT_FILES[kind];
    await writeFile(join(directory, name), `${kind}\n`, { mode: 0o600 });
    const digest = createHash("sha256").update(`${kind}\n`).digest("hex");
    files[kind] = { file: name, bytes: Buffer.byteLength(`${kind}\n`), sha256: digest };
  }
  const manifest = {
    version: 1,
    packageId: "f".repeat(64),
    phase: "final-delta-export",
    snapshotMode: "full-replacement-post-freeze",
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

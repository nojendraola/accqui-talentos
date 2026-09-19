import assert from "node:assert/strict";
import test from "node:test";

import {
  STORAGE_MAPPINGS,
  copyAndVerifyStorage,
  createGcsMetadataReader,
  normalizeGcsListing,
  reconcileStorageClass,
  storageCopyPreflightSafe,
  storagePlan,
  verifyStorageCopy,
} from "../../scripts/gcp/production-data-storage.mjs";
import { PRODUCTION_DATA_ACKNOWLEDGEMENT } from "../../scripts/gcp/production-data-common.mjs";

test("storage plan covers exactly the three isolated production buckets", () => {
  assert.deepEqual(
    STORAGE_MAPPINGS.map(({ dataClass }) => dataClass),
    ["recruitment", "property", "community"],
  );
  assert.equal(
    STORAGE_MAPPINGS.every(({ target }) =>
      target.startsWith("accqui-platform-production-"),
    ),
    true,
  );
  const plan = storagePlan();
  assert.equal(plan.dryRun, true);
  assert.equal(plan.objectNamesIncluded, false);
  assert.equal(JSON.stringify(plan).includes("candidate-files"), false);
});

test("storage copy refuses before any cloud call without acknowledgement", async () => {
  let commands = 0;
  await assert.rejects(
    copyAndVerifyStorage({
      env: {},
      runner: () => {
        commands += 1;
        return { status: 0, stdout: "[]" };
      },
    }),
    /production_data_acknowledgement_required/,
  );
  assert.equal(commands, 0);
});

function exactStorageRunner(calls) {
  return (command, args) => {
    calls.push({ command, args });
    if (args.includes("describe")) {
      return {
        status: 0,
        stdout: JSON.stringify({
          location: "EUROPE-WEST2",
          uniform_bucket_level_access: true,
          public_access_prevention: "enforced",
          soft_delete_policy: { retentionDurationSeconds: "1209600" },
        }),
      };
    }
    if (args.includes("get-iam-policy")) {
      return { status: 0, stdout: '{"bindings":[]}' };
    }
    if (args.includes("rsync")) return { status: 0, stdout: "" };
    return {
      status: 1,
      stderr: "private/member-sensitive-document.pdf",
    };
  };
}

function exactMetadataReader(calls) {
  return async (bucketName) => {
    calls.push(bucketName);
    return [
      {
        name: "private/member-sensitive-document.pdf",
        size: "17",
        crc32c: "AAAAAA==",
      },
    ];
  };
}

test("SDK reader requests only reconciliation fields and paginates", async () => {
  const calls = [];
  const storage = {
    bucket(bucketName) {
      assert.equal(bucketName, "private-bucket");
      return {
        async getFiles(options) {
          calls.push(options);
          if (!options.pageToken) {
            return [
              [],
              { pageToken: "next-page" },
              {
                items: [
                  { name: "one", size: "1", crc32c: "AAAAAA==" },
                ],
                nextPageToken: "next-page",
              },
            ];
          }
          return [
            [],
            {},
            {
              items: [
                {
                  name: "two",
                  size: "2",
                  metadata: { sha256: "b".repeat(64) },
                },
              ],
            },
          ];
        },
      };
    },
  };
  const reader = createGcsMetadataReader({ storage });
  const objects = await reader("private-bucket");
  assert.equal(objects.length, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].autoPaginate, false);
  assert.equal(
    calls[0].fields,
    "items(name,size,crc32c,md5Hash,metadata),nextPageToken",
  );
  assert.equal(calls[1].pageToken, "next-page");
});

test("read-only verification checks all three classes without emitting names", async () => {
  const calls = [];
  const metadataCalls = [];
  const result = await verifyStorageCopy({
    runner: exactStorageRunner(calls),
    metadataReader: exactMetadataReader(metadataCalls),
  });
  assert.equal(result.ok, true);
  assert.equal(result.totals.sourceObjects, 3);
  assert.equal(result.totals.targetObjects, 3);
  assert.equal(JSON.stringify(result).includes("member-sensitive"), false);
  assert.equal(metadataCalls.length, 6);
  assert.equal(calls.some(({ args }) => args.includes("ls")), false);
  assert.equal(calls.some(({ args }) => args.includes("rsync")), false);
});

test("acknowledged copy uses no-clobber and reconciles all classes", async () => {
  const calls = [];
  const metadataCalls = [];
  const result = await copyAndVerifyStorage({
    env: {
      ACCQUI_PRODUCTION_DATA_ACK: PRODUCTION_DATA_ACKNOWLEDGEMENT,
    },
    runner: exactStorageRunner(calls),
    metadataReader: exactMetadataReader(metadataCalls),
  });
  assert.equal(result.ok, true);
  assert.equal(result.sourceStable, true);
  const copies = calls.filter(({ args }) => args.includes("rsync"));
  assert.equal(copies.length, 3);
  assert.equal(copies.every(({ args }) => args.includes("--no-clobber")), true);
  assert.equal(metadataCalls.length, 12);
});

test("SDK failures are reduced to a fixed non-name-emitting error", async () => {
  await assert.rejects(
    verifyStorageCopy({
      runner: exactStorageRunner([]),
      metadataReader: async () => {
        throw new Error("failed for private/secret-file.pdf");
      },
    }),
    (error) =>
      error.message === "storage_bucket_listing_failed" &&
      !error.message.includes("secret-file"),
  );
});

test("GCS listings accept documented checksum shapes without exposing names", () => {
  const objects = normalizeGcsListing([
    {
      name: "private/evidence-one.pdf",
      size: "11",
      metadata: { sha256: "a".repeat(64) },
    },
    {
      url: "gs://bucket/private/video-two.mp4",
      size: 22,
      crc32c_hash: "AAAAAA==",
    },
  ]);
  assert.equal(objects.length, 2);
  const report = reconcileStorageClass(objects, objects);
  assert.equal(report.ready, true);
  assert.equal(JSON.stringify(report).includes("evidence-one"), false);
  assert.equal(JSON.stringify(report).includes("video-two"), false);
});

test("reconciliation detects missing, unexpected and checksum mismatches", () => {
  const source = normalizeGcsListing([
    { name: "one", size: 1, crc32c: "AAAAAA==" },
    { name: "two", size: 2, crc32c: "BBBBBB==" },
  ]);
  const target = normalizeGcsListing([
    { name: "one", size: 1, crc32c: "CCCCCC==" },
    { name: "three", size: 3, crc32c: "DDDDDD==" },
  ]);
  const report = reconcileStorageClass(source, target);
  assert.equal(report.ready, false);
  assert.equal(report.missing, 1);
  assert.equal(report.unexpected, 1);
  assert.equal(report.mismatched, 1);
  assert.equal(storageCopyPreflightSafe(report), false);
  assert.equal(report.source.objects, 2);
  assert.equal(report.source.bytes, 3);
  assert.equal(JSON.stringify(report).includes('"one"'), false);
});

test("empty data-class buckets reconcile exactly", () => {
  const report = reconcileStorageClass([], []);
  assert.equal(report.ready, true);
  assert.equal(report.source.objects, 0);
  assert.equal(report.target.bytes, 0);
  assert.equal(report.source.checksum, report.target.checksum);
});

test("invalid and duplicate object records fail closed", () => {
  assert.throws(
    () => normalizeGcsListing([{ name: "private/file", size: 1 }]),
    /storage_listing_object_invalid/,
  );
  assert.throws(
    () =>
      normalizeGcsListing([
        { name: "same", size: 1, crc32c: "AAAAAA==" },
        { name: "same", size: 1, crc32c: "AAAAAA==" },
      ]),
    /storage_listing_duplicate_object/,
  );
});

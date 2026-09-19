#!/usr/bin/env node

/**
 * Copy the three immutable staging data-class buckets to their production
 * equivalents and reconcile object count, bytes and checksums. Object names
 * remain in memory only and are never emitted in reports or command errors.
 */

import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Storage } from "@google-cloud/storage";

import {
  PRODUCTION_TARGET,
  createCommandRunner,
  printSafeJson,
  requireProductionDataAcknowledgement,
  runQuietly,
  safeErrorCode,
  sha256Text,
} from "./production-data-common.mjs";

export const STORAGE_MAPPINGS = Object.freeze([
  {
    dataClass: "recruitment",
    source: "accqui-platform-staging-recruitment-351995872901",
    target: "accqui-platform-production-recruitment-351995872901",
  },
  {
    dataClass: "property",
    source: "accqui-platform-staging-property-351995872901",
    target: "accqui-platform-production-property-351995872901",
  },
  {
    dataClass: "community",
    source: "accqui-platform-staging-community-351995872901",
    target: "accqui-platform-production-community-351995872901",
  },
]);

function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { phase: { type: "string", default: "plan" } },
    strict: true,
  });
  return values;
}

export function storagePlan() {
  return {
    ok: true,
    dryRun: true,
    projectId: PRODUCTION_TARGET.projectId,
    mappings: STORAGE_MAPPINGS.map(({ dataClass, source, target }) => ({
      dataClass,
      sourceBucketDigest: sha256Text(source),
      targetBucketDigest: sha256Text(target),
    })),
    reconciliation: ["object-count", "total-bytes", "aggregate-checksum"],
    objectNamesIncluded: false,
  };
}

function parseJson(output, failureCode) {
  try {
    return JSON.parse(output || "[]");
  } catch {
    throw new Error(failureCode);
  }
}

function objectEntries(payload) {
  if (Array.isArray(payload)) return payload.flatMap(objectEntries);
  if (!payload || typeof payload !== "object") return [];
  if (Array.isArray(payload.items)) return payload.items.flatMap(objectEntries);
  return [payload];
}

function objectName(entry) {
  if (typeof entry.name === "string" && entry.name) return entry.name;
  if (typeof entry.url === "string" && entry.url.startsWith("gs://")) {
    const slash = entry.url.indexOf("/", 5);
    return slash === -1 ? "" : entry.url.slice(slash + 1);
  }
  return "";
}

function objectChecksum(entry) {
  const customSha256 = entry.metadata?.sha256 ?? entry.customMetadata?.sha256;
  if (typeof customSha256 === "string" && /^[a-f0-9]{64}$/i.test(customSha256)) {
    return `sha256:${customSha256.toLowerCase()}`;
  }
  const crc32c =
    entry.crc32c ?? entry.crc32cHash ?? entry.crc32c_hash ?? entry.metadata?.crc32c;
  if (typeof crc32c === "string" && crc32c.length > 0) return `crc32c:${crc32c}`;
  const md5 = entry.md5Hash ?? entry.md5_hash ?? entry.metadata?.md5Hash;
  if (typeof md5 === "string" && md5.length > 0) return `md5:${md5}`;
  return "";
}

export function normalizeGcsListing(payload) {
  const normalized = [];
  for (const entry of objectEntries(payload)) {
    const name = objectName(entry);
    const checksum = objectChecksum(entry);
    const bytes = Number(entry.size ?? entry.metadata?.size);
    const appearsToBeObject = name || checksum || Number.isFinite(bytes);
    if (!appearsToBeObject) continue;
    if (
      !name ||
      name.includes("\0") ||
      !checksum ||
      !Number.isSafeInteger(bytes) ||
      bytes < 0
    ) {
      throw new Error("storage_listing_object_invalid");
    }
    normalized.push({ name, bytes, checksum });
  }
  normalized.sort((left, right) => left.name.localeCompare(right.name));
  if (new Set(normalized.map(({ name }) => name)).size !== normalized.length) {
    throw new Error("storage_listing_duplicate_object");
  }
  return normalized;
}

function aggregateObjects(objects) {
  const digest = createHash("sha256");
  for (const object of objects) {
    digest.update(object.name);
    digest.update("\0");
    digest.update(String(object.bytes));
    digest.update("\0");
    digest.update(object.checksum);
    digest.update("\n");
  }
  return {
    objects: objects.length,
    bytes: objects.reduce((total, object) => total + object.bytes, 0),
    checksum: digest.digest("hex"),
  };
}

export function reconcileStorageClass(source, target) {
  const sourceByName = new Map(source.map((item) => [item.name, item]));
  const targetByName = new Map(target.map((item) => [item.name, item]));
  let missing = 0;
  let unexpected = 0;
  let mismatched = 0;
  for (const [name, item] of sourceByName) {
    const candidate = targetByName.get(name);
    if (!candidate) missing += 1;
    else if (candidate.bytes !== item.bytes || candidate.checksum !== item.checksum) {
      mismatched += 1;
    }
  }
  for (const name of targetByName.keys()) {
    if (!sourceByName.has(name)) unexpected += 1;
  }
  const sourceAggregate = aggregateObjects(source);
  const targetAggregate = aggregateObjects(target);
  return {
    ready:
      missing === 0 &&
      unexpected === 0 &&
      mismatched === 0 &&
      sourceAggregate.objects === targetAggregate.objects &&
      sourceAggregate.bytes === targetAggregate.bytes &&
      sourceAggregate.checksum === targetAggregate.checksum,
    source: sourceAggregate,
    target: targetAggregate,
    missing,
    unexpected,
    mismatched,
  };
}

export function storageCopyPreflightSafe(reconciliation) {
  return reconciliation.unexpected === 0 && reconciliation.mismatched === 0;
}

function assertPrivateBucket(details) {
  const uniform =
    details?.uniform_bucket_level_access === true ||
    details?.iamConfiguration?.uniformBucketLevelAccess?.enabled === true;
  const prevention =
    details?.public_access_prevention ??
    details?.iamConfiguration?.publicAccessPrevention;
  if (!uniform || prevention !== "enforced") {
    throw new Error("storage_bucket_privacy_check_failed");
  }
}

function assertNoPublicPrincipals(policy) {
  const members = (policy?.bindings ?? []).flatMap((binding) => binding.members ?? []);
  if (members.includes("allUsers") || members.includes("allAuthenticatedUsers")) {
    throw new Error("storage_bucket_public_principal_detected");
  }
}

function assertProductionBucketControls(details) {
  const location = details?.location?.toUpperCase();
  const retention = String(
    details?.soft_delete_policy?.retentionDurationSeconds ??
      details?.softDeletePolicy?.retentionDurationSeconds ??
      "",
  ).replace(/s$/, "");
  if (
    location !== PRODUCTION_TARGET.region.toUpperCase() ||
    retention !== "1209600"
  ) {
    throw new Error("storage_production_controls_check_failed");
  }
}

function gcloudJson(runner, args, env, failureCode) {
  const output = runQuietly(
    runner,
    "gcloud",
    args,
    { env, timeout: 5 * 60 * 1_000 },
    failureCode,
  );
  return parseJson(output, failureCode);
}

export function createGcsMetadataReader({
  storage = new Storage({ projectId: PRODUCTION_TARGET.projectId }),
} = {}) {
  return async (bucketName) => {
    const objects = [];
    let pageToken;
    do {
      const [, nextQuery, apiResponse] = await storage
        .bucket(bucketName)
        .getFiles({
          autoPaginate: false,
          fields: "items(name,size,crc32c,md5Hash,metadata),nextPageToken",
          maxResults: 1_000,
          ...(pageToken ? { pageToken } : {}),
        });
      const items = Array.isArray(apiResponse?.items) ? apiResponse.items : [];
      objects.push(...items);
      pageToken = nextQuery?.pageToken ?? apiResponse?.nextPageToken;
    } while (pageToken);
    return objects;
  };
}

async function inspectBucket(
  runner,
  metadataReader,
  bucket,
  env,
  { production = false } = {},
) {
  const uri = `gs://${bucket}`;
  const details = gcloudJson(
    runner,
    ["storage", "buckets", "describe", uri, "--format=json"],
    env,
    "storage_bucket_describe_failed",
  );
  const policy = gcloudJson(
    runner,
    ["storage", "buckets", "get-iam-policy", uri, "--format=json"],
    env,
    "storage_bucket_policy_failed",
  );
  assertPrivateBucket(details);
  assertNoPublicPrincipals(policy);
  if (production) assertProductionBucketControls(details);
  let listing;
  try {
    listing = await metadataReader(bucket);
  } catch {
    // SDK errors can contain bucket or object names. Keep the public failure
    // surface aggregate-only, like the subprocess wrapper above.
    throw new Error("storage_bucket_listing_failed");
  }
  return normalizeGcsListing(listing);
}

function safeClassResult(dataClass, reconciliation) {
  return {
    dataClass,
    ready: reconciliation.ready,
    source: reconciliation.source,
    target: reconciliation.target,
    missing: reconciliation.missing,
    unexpected: reconciliation.unexpected,
    mismatched: reconciliation.mismatched,
  };
}

export async function verifyStorageCopy({
  env = process.env,
  runner = createCommandRunner(),
  metadataReader = createGcsMetadataReader(),
} = {}) {
  const classes = [];
  for (const mapping of STORAGE_MAPPINGS) {
    const source = await inspectBucket(
      runner,
      metadataReader,
      mapping.source,
      env,
    );
    const target = await inspectBucket(
      runner,
      metadataReader,
      mapping.target,
      env,
      { production: true },
    );
    classes.push(
      safeClassResult(mapping.dataClass, reconcileStorageClass(source, target)),
    );
  }
  const ready = classes.every((item) => item.ready);
  return {
    ok: ready,
    phase: "verify",
    classes,
    totals: {
      sourceObjects: classes.reduce((total, item) => total + item.source.objects, 0),
      sourceBytes: classes.reduce((total, item) => total + item.source.bytes, 0),
      targetObjects: classes.reduce((total, item) => total + item.target.objects, 0),
      targetBytes: classes.reduce((total, item) => total + item.target.bytes, 0),
      mismatches: classes.reduce(
        (total, item) =>
          total + item.missing + item.unexpected + item.mismatched,
        0,
      ),
    },
    objectNamesIncluded: false,
  };
}

export async function copyAndVerifyStorage({
  env = process.env,
  runner = createCommandRunner(),
  metadataReader = createGcsMetadataReader(),
} = {}) {
  requireProductionDataAcknowledgement(env);
  const before = new Map();
  const targetBefore = new Map();
  for (const mapping of STORAGE_MAPPINGS) {
    before.set(
      mapping.dataClass,
      await inspectBucket(runner, metadataReader, mapping.source, env),
    );
    targetBefore.set(
      mapping.dataClass,
      await inspectBucket(runner, metadataReader, mapping.target, env, {
        production: true,
      }),
    );
    const safety = reconcileStorageClass(
      before.get(mapping.dataClass),
      targetBefore.get(mapping.dataClass),
    );
    if (!storageCopyPreflightSafe(safety)) {
      throw new Error("storage_target_preflight_mismatch");
    }
  }

  for (const mapping of STORAGE_MAPPINGS) {
    runQuietly(
      runner,
      "gcloud",
      [
        "storage",
        "rsync",
        "--recursive",
        "--no-clobber",
        `gs://${mapping.source}`,
        `gs://${mapping.target}`,
        `--project=${PRODUCTION_TARGET.projectId}`,
        "--quiet",
      ],
      { env, timeout: 60 * 60 * 1_000 },
      "storage_copy_failed",
    );
  }

  const classes = [];
  let sourceStable = true;
  for (const mapping of STORAGE_MAPPINGS) {
    const sourceAfter = await inspectBucket(
      runner,
      metadataReader,
      mapping.source,
      env,
    );
    const target = await inspectBucket(
      runner,
      metadataReader,
      mapping.target,
      env,
      { production: true },
    );
    const stability = reconcileStorageClass(
      before.get(mapping.dataClass),
      sourceAfter,
    );
    sourceStable = sourceStable && stability.ready;
    classes.push(
      safeClassResult(
        mapping.dataClass,
        reconcileStorageClass(sourceAfter, target),
      ),
    );
  }
  const ready = sourceStable && classes.every((item) => item.ready);
  return {
    ok: ready,
    phase: "copy-verify",
    sourceStable,
    classes,
    totals: {
      sourceObjects: classes.reduce((total, item) => total + item.source.objects, 0),
      sourceBytes: classes.reduce((total, item) => total + item.source.bytes, 0),
      targetObjects: classes.reduce((total, item) => total + item.target.objects, 0),
      targetBytes: classes.reduce((total, item) => total + item.target.bytes, 0),
      mismatches: classes.reduce(
        (total, item) =>
          total + item.missing + item.unexpected + item.mismatched,
        0,
      ),
    },
    objectNamesIncluded: false,
  };
}

async function main() {
  const values = parseCli(process.argv.slice(2));
  if (values.phase === "plan") {
    printSafeJson(storagePlan());
    return;
  }
  if (values.phase === "verify") {
    const result = await verifyStorageCopy();
    printSafeJson(result);
    if (!result.ok) process.exitCode = 1;
    return;
  }
  if (values.phase === "copy-verify") {
    const result = await copyAndVerifyStorage();
    printSafeJson(result);
    if (!result.ok) process.exitCode = 1;
    return;
  }
  throw new Error("storage_phase_invalid");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`${safeErrorCode(error)}\n`);
    process.exitCode = 1;
  });
}

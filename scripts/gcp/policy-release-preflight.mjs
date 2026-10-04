#!/usr/bin/env node

/** Offline byte-binding check; never a human/legal approval or launch permit.
 * Node 22. No environment configuration, network, content rendering or writes.
 *
 * CLI: node policy-release-preflight.mjs --manifest FILE --manifest-sha256 HEX
 *      --reviewed-artifacts FILE
 * The manifest is the exact API consent/documents.ts schema (UTF-8, <=16 KiB).
 * The separately supplied artifact index is JSON:
 * {schemaVersion:1, documents:{<purpose>:{status:"approved",version,href,title,path}}}
 * Exactly the three API purposes are required. Paths are local, relative to the
 * index file (or absolute). Each file is an opaque, nonempty artifact <=4 MiB.
 * No serialization/normalization is chosen here: supply the actual bytes reviewed
 * for that canonical document, not TS source or a digest of an invented encoding.
 * Artifact review status is an operator assertion, NOT authenticated approval.
 * Exit 0 means byte parity with the supplied pins and a cleared SOURCE review
 * gate only. launchReady is ALWAYS false; independent release review is required.
 */

import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Kept aligned with API consent/documents.ts and web consent-contract.ts.
export const CONSENT_HREFS = Object.freeze({
  terms_acceptance: "/terms",
  privacy_acknowledgement: "/privacy",
  promotional_email: "/legal/marketing",
});
const PURPOSES = Object.freeze(Object.keys(CONSENT_HREFS));
const SLUGS = ["terms", "privacy", "marketing"];
const SHA256 = /^[0-9a-f]{64}$/;
const MANIFEST_LIMIT = 16_384;
const INDEX_LIMIT = 16_384;
const ARTIFACT_LIMIT = 4 * 1024 * 1024;
const refusalCodes = new WeakMap();

class Refusal extends Error {
  constructor(code) { super(code); this.code = code; refusalCodes.set(this, code); }
}
function requireCondition(condition, code) {
  if (!condition) throw new Refusal(code);
}
function exactRecord(value, expected, code) {
  requireCondition(value !== null && typeof value === "object"
    && Object.getPrototypeOf(value) === Object.prototype, code);
  const keys = Reflect.ownKeys(value);
  requireCondition(keys.length === expected.length && keys.every((key) =>
    typeof key === "string" && expected.includes(key)
    && Object.getOwnPropertyDescriptor(value, key)?.enumerable === true
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), "value")), code);
  return value;
}
function text(value, maximum, code) {
  requireCondition(typeof value === "string" && value.length > 0
    && [...value].length <= maximum && value.trim() === value
    && !/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value), code);
}
function bytes(value, maximum, code) {
  requireCondition(value instanceof Uint8Array && value.byteLength > 0
    && value.byteLength <= maximum, code);
  return Buffer.from(value);
}
function digest(value) { return createHash("sha256").update(value).digest("hex"); }

function parseJson(value, maximum, code) {
  const raw = bytes(value, maximum, code);
  const source = raw.toString("utf8");
  requireCondition(Buffer.from(source, "utf8").equals(raw), code);
  let parsed;
  try { parsed = JSON.parse(source); } catch { throw new Refusal(code); }
  // JSON.parse silently accepts duplicate keys. Reject ambiguity even for escaped
  // spellings of the same key. Syntax has already been checked by JSON.parse.
  const stack = [];
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]:,]/gu)) {
    if (token === "{" || token === "[") {
      stack.push({ object: token === "{", keyExpected: token === "{", keys: new Set() });
    } else if (token === "}" || token === "]") stack.pop();
    else if (token === ":") stack.at(-1).keyExpected = false;
    else if (token === "," && stack.at(-1)?.object) stack.at(-1).keyExpected = true;
    else if (token.startsWith('"') && stack.at(-1)?.keyExpected) {
      const key = JSON.parse(token);
      requireCondition(!stack.at(-1).keys.has(key), code);
      stack.at(-1).keys.add(key);
    }
  }
  return parsed;
}

/** Pure projection from the EXISTING web registry; no content hashes are minted. */
export function policyBindingsFromRegistry(registry) {
  return {
    version: registry.REWARDS_POLICY_VERSION,
    requiresReview: registry.REWARDS_POLICIES_REQUIRE_REVIEW,
    documents: Object.fromEntries(PURPOSES.map((purpose, index) => [purpose, {
      href: CONSENT_HREFS[purpose], title: registry.REWARDS_POLICIES[SLUGS[index]].title,
    }])),
  };
}

/** Pure API-compatible manifest validation, pinning the ORIGINAL UTF-8 bytes. */
export function parseConsentManifest(manifestBytes, expectedManifestSha256) {
  requireCondition(typeof expectedManifestSha256 === "string"
    && SHA256.test(expectedManifestSha256), "MANIFEST_DIGEST_REQUIRED");
  const raw = bytes(manifestBytes, MANIFEST_LIMIT, "MANIFEST_INVALID");
  requireCondition(digest(raw) === expectedManifestSha256, "MANIFEST_DIGEST_MISMATCH");
  const manifest = exactRecord(parseJson(raw, MANIFEST_LIMIT, "MANIFEST_INVALID"),
    ["schemaVersion", "status", "documents"], "MANIFEST_INVALID");
  requireCondition(manifest.schemaVersion === 1, "MANIFEST_INVALID");
  requireCondition(manifest.status === "approved", "MANIFEST_NOT_APPROVED");
  exactRecord(manifest.documents, PURPOSES, "MANIFEST_INVALID");
  for (const purpose of PURPOSES) {
    const document = exactRecord(manifest.documents[purpose],
      ["version", "sha256", "href", "title"], "MANIFEST_INVALID");
    text(document.version, 100, "MANIFEST_INVALID");
    text(document.title, 120, "MANIFEST_INVALID");
    requireCondition(typeof document.sha256 === "string" && SHA256.test(document.sha256), "MANIFEST_INVALID");
    requireCondition(document.href === CONSENT_HREFS[purpose], "MANIFEST_HREF_INVALID");
  }
  return manifest;
}

function report(codes, digests = {}, byteParity = false) {
  return { byteParity, launchReady: false,
    codes: [...new Set([...codes, "HUMAN_LEGAL_APPROVAL_NOT_VERIFIED"])], digests };
}

/** Pure verifier. reviewedArtifacts has exactly three purpose keys, each with
 * {status,version,href,title,bytes}. Registry bindings must come from the target
 * web source. Stale means mismatched supplied digest, version, title or bytes;
 * this cannot establish review age, deployed parity, legality or provenance.
 * Reports contain only fixed codes, booleans and computed known-purpose digests.
 */
export function verifyPolicyRelease(input, bindings) {
  const codes = [];
  const digests = {};
  try {
    exactRecord(bindings, ["version", "requiresReview", "documents"], "POLICY_REGISTRY_INVALID");
    text(bindings.version, 100, "POLICY_REGISTRY_INVALID");
    requireCondition(typeof bindings.requiresReview === "boolean", "POLICY_REGISTRY_INVALID");
    if (bindings.requiresReview) codes.push("POLICIES_REQUIRE_REVIEW");
    exactRecord(bindings.documents, PURPOSES, "POLICY_REGISTRY_INVALID");
    for (const purpose of PURPOSES) {
      const document = exactRecord(bindings.documents[purpose], ["href", "title"], "POLICY_REGISTRY_INVALID");
      text(document.title, 120, "POLICY_REGISTRY_INVALID");
      requireCondition(document.href === CONSENT_HREFS[purpose], "POLICY_REGISTRY_INVALID");
    }
    exactRecord(input, ["manifestBytes", "expectedManifestSha256", "reviewedArtifacts"], "INPUT_INVALID");
    const manifest = parseConsentManifest(input.manifestBytes, input.expectedManifestSha256);
    digests.manifest = digest(input.manifestBytes);
    exactRecord(input.reviewedArtifacts, PURPOSES, "ARTIFACTS_INVALID");
    for (const purpose of PURPOSES) {
      const artifact = exactRecord(input.reviewedArtifacts[purpose],
        ["status", "version", "href", "title", "bytes"], "ARTIFACTS_INVALID");
      requireCondition(artifact.status === "approved", "ARTIFACT_NOT_APPROVED");
      const document = manifest.documents[purpose];
      requireCondition(document.version === bindings.version && artifact.version === document.version,
        "DOCUMENT_VERSION_STALE");
      requireCondition(document.title === bindings.documents[purpose].title && artifact.title === document.title,
        "DOCUMENT_TITLE_STALE");
      requireCondition(artifact.href === document.href, "ARTIFACT_HREF_INVALID");
      digests[purpose] = digest(bytes(artifact.bytes, ARTIFACT_LIMIT, "ARTIFACT_BYTES_INVALID"));
      requireCondition(digests[purpose] === document.sha256, "DOCUMENT_DIGEST_MISMATCH");
    }
    return report([...codes, "BYTE_PARITY_VERIFIED"], digests, true);
  } catch (error) {
    // Never project an arbitrary error message/code, path, title or input field.
    return report([...codes, refusalCodes.get(error) ?? "INPUT_INVALID"], digests);
  }
}

async function readLocalBytes(path, maximum) {
  // Nonblocking open also prevents a supplied FIFO from hanging before stat.
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    requireCondition((await file.stat()).isFile(), "LOCAL_INPUT_UNAVAILABLE");
    const buffer = Buffer.alloc(maximum + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    requireCondition(length > 0 && length <= maximum, "LOCAL_INPUT_UNAVAILABLE");
    return buffer.subarray(0, length);
  } finally { await file.close(); }
}
function localPath(value, base) {
  requireCondition(typeof value === "string" && value.length > 0 && value.length <= 4096
    && !/[\x00-\x1f\x7f]/u.test(value) && !/^(?:[a-z][a-z\d+.-]*:|\/\/|\\\\)/iu.test(value),
  "LOCAL_PATH_INVALID");
  return resolve(base, value);
}
function loadRegistry() {
  // Node 22's require supports this dependency-free TS registry without a build,
  // module-type warnings, executing Next.js, or writing generated files.
  return policyBindingsFromRegistry(createRequire(import.meta.url)("../../src/lib/legal/rewards-policies.ts"));
}

/** Read-only CLI adapter. I/O seams allow focused tests with memory-only files. */
export async function runCli(argv, { readBytes = readLocalBytes, registry = loadRegistry } = {}) {
  let bindings;
  let reviewRequired = false;
  try {
    bindings = registry();
    reviewRequired = bindings.requiresReview === true;
    const flags = ["--manifest", "--manifest-sha256", "--reviewed-artifacts"];
    requireCondition(Array.isArray(argv) && argv.length === 6, "CLI_ARGUMENTS_INVALID");
    const options = {};
    for (let index = 0; index < argv.length; index += 2) {
      requireCondition(flags.includes(argv[index]) && !Object.hasOwn(options, argv[index]), "CLI_ARGUMENTS_INVALID");
      options[argv[index]] = argv[index + 1];
    }
    requireCondition(typeof options["--manifest-sha256"] === "string"
      && SHA256.test(options["--manifest-sha256"]), "MANIFEST_DIGEST_REQUIRED");
    const manifestPath = localPath(options["--manifest"], process.cwd());
    const indexPath = localPath(options["--reviewed-artifacts"], process.cwd());
    const manifestBytes = await readBytes(manifestPath, MANIFEST_LIMIT);
    // Validate the manifest before loading any artifact paths.
    parseConsentManifest(manifestBytes, options["--manifest-sha256"]);
    const index = exactRecord(parseJson(await readBytes(indexPath, INDEX_LIMIT), INDEX_LIMIT, "ARTIFACT_INDEX_INVALID"),
      ["schemaVersion", "documents"], "ARTIFACT_INDEX_INVALID");
    requireCondition(index.schemaVersion === 1, "ARTIFACT_INDEX_INVALID");
    exactRecord(index.documents, PURPOSES, "ARTIFACT_INDEX_INVALID");
    const reviewedArtifacts = {};
    // Validate every descriptor before performing further I/O.
    for (const purpose of PURPOSES) {
      const artifact = exactRecord(index.documents[purpose],
        ["status", "version", "href", "title", "path"], "ARTIFACT_INDEX_INVALID");
      requireCondition(artifact.status === "approved", "ARTIFACT_NOT_APPROVED");
      localPath(artifact.path, dirname(indexPath));
    }
    for (const purpose of PURPOSES) {
      const { path, ...metadata } = index.documents[purpose];
      reviewedArtifacts[purpose] = { ...metadata,
        bytes: await readBytes(localPath(path, dirname(indexPath)), ARTIFACT_LIMIT) };
    }
    const result = verifyPolicyRelease({ manifestBytes,
      expectedManifestSha256: options["--manifest-sha256"], reviewedArtifacts }, bindings);
    return { report: result, exitCode: result.byteParity && bindings.requiresReview === false ? 0 : 1 };
  } catch (error) {
    const codes = reviewRequired ? ["POLICIES_REQUIRE_REVIEW"] : [];
    return { exitCode: 1, report: report([...codes,
      refusalCodes.get(error) ?? "LOCAL_INPUT_UNAVAILABLE"]) };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await runCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(result.report)}\n`);
  process.exitCode = result.exitCode;
}

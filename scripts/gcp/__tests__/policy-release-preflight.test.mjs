import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  CONSENT_HREFS, parseConsentManifest, policyBindingsFromRegistry, runCli, verifyPolicyRelease,
} from "../policy-release-preflight.mjs";

const SCRIPT = fileURLToPath(new URL("../policy-release-preflight.mjs", import.meta.url));
const PURPOSES = Object.keys(CONSENT_HREFS);
const PRIVATE = "SYNTHETIC_PRIVATE_CONTENT_DO_NOT_LOG";
const sha = (raw) => createHash("sha256").update(raw).digest("hex");
const encode = (value) => Buffer.from(JSON.stringify(value));

// Entirely synthetic review assertions/content. No real policy is approved and
// no artifact, manifest, receipt or output fixture is written to disk.
function fixture() {
  const bindings = { version: "TEST-ONLY-v1", requiresReview: false, documents: {} };
  const reviewedArtifacts = {};
  const manifest = { schemaVersion: 1, status: "approved", documents: {} };
  for (const purpose of PURPOSES) {
    const bytes = Buffer.from(`${PRIVATE}:${purpose}\r\nUnicode café 👋`);
    const metadata = { version: bindings.version, href: CONSENT_HREFS[purpose], title: `Test ${purpose}` };
    bindings.documents[purpose] = { href: metadata.href, title: metadata.title };
    reviewedArtifacts[purpose] = { status: "approved", ...metadata, bytes };
    manifest.documents[purpose] = { ...metadata, sha256: sha(bytes) };
  }
  return { bindings, reviewedArtifacts, manifest };
}
function inputOf(value, raw = encode(value.manifest)) {
  return { manifestBytes: raw, expectedManifestSha256: sha(raw), reviewedArtifacts: value.reviewedArtifacts };
}
function verify(value) { return verifyPolicyRelease(inputOf(value), value.bindings); }
function refuses(result, code) {
  assert.equal(result.byteParity, false);
  assert.equal(result.launchReady, false);
  assert.ok(result.codes.includes(code), JSON.stringify(result));
  assert.ok(result.codes.includes("HUMAN_LEGAL_APPROVAL_NOT_VERIFIED"));
  assert.ok(!JSON.stringify(result).includes(PRIVATE));
}

test("exact byte bindings pass without conferring human/legal approval or launch readiness", () => {
  const value = fixture();
  const before = encode(value.manifest);
  const result = verify(value);
  assert.deepEqual(result, {
    byteParity: true, launchReady: false,
    codes: ["BYTE_PARITY_VERIFIED", "HUMAN_LEGAL_APPROVAL_NOT_VERIFIED"],
    digests: { manifest: sha(before), ...Object.fromEntries(PURPOSES.map((purpose) =>
      [purpose, sha(value.reviewedArtifacts[purpose].bytes)])) },
  });
  assert.deepEqual(encode(value.manifest), before);
  assert.equal(value.reviewedArtifacts.terms_acceptance.status, "approved");
  assert.ok(!JSON.stringify(result).includes(PRIVATE));
});

test("the review gate independently blocks release even when supplied bytes match", () => {
  const value = fixture(); value.bindings.requiresReview = true;
  const result = verify(value);
  assert.equal(result.byteParity, true);
  assert.equal(result.launchReady, false);
  assert.ok(result.codes.includes("POLICIES_REQUIRE_REVIEW"));
});

test("manifest digest covers exact original bytes, whitespace and key ordering", () => {
  const value = fixture();
  const input = inputOf(value);
  for (const raw of [Buffer.concat([input.manifestBytes, Buffer.from("\n")]),
    Buffer.from(JSON.stringify(value.manifest, null, 2)),
    encode({ documents: value.manifest.documents, status: "approved", schemaVersion: 1 })]) {
    refuses(verifyPolicyRelease({ ...input, manifestBytes: raw }, value.bindings), "MANIFEST_DIGEST_MISMATCH");
    assert.equal(verifyPolicyRelease({ ...input, manifestBytes: raw,
      expectedManifestSha256: sha(raw) }, value.bindings).byteParity, true);
  }
});

for (const [label, edit, code] of [
  ["draft manifest", (v) => { v.manifest.status = "draft"; }, "MANIFEST_NOT_APPROVED"],
  ["unreviewed manifest", (v) => { v.manifest.status = "reviewed"; }, "MANIFEST_NOT_APPROVED"],
  ["wrong schema", (v) => { v.manifest.schemaVersion = 2; }, "MANIFEST_INVALID"],
  ["unknown manifest field", (v) => { v.manifest.approvedBy = PRIVATE; }, "MANIFEST_INVALID"],
  ["missing purpose", (v) => { delete v.manifest.documents.promotional_email; }, "MANIFEST_INVALID"],
  ["unknown purpose", (v) => { v.manifest.documents[PRIVATE] = {}; }, "MANIFEST_INVALID"],
  ["array documents", (v) => { v.manifest.documents = Object.values(v.manifest.documents); }, "MANIFEST_INVALID"],
  ["unknown document field", (v) => { v.manifest.documents.terms_acceptance.email = PRIVATE; }, "MANIFEST_INVALID"],
  ["missing document field", (v) => { delete v.manifest.documents.terms_acceptance.title; }, "MANIFEST_INVALID"],
  ["uppercase document digest", (v) => { v.manifest.documents.terms_acceptance.sha256 = "A".repeat(64); }, "MANIFEST_INVALID"],
  ["short document digest", (v) => { v.manifest.documents.terms_acceptance.sha256 = "a".repeat(63); }, "MANIFEST_INVALID"],
  ["blank version", (v) => { v.manifest.documents.terms_acceptance.version = ""; }, "MANIFEST_INVALID"],
  ["long version", (v) => { v.manifest.documents.terms_acceptance.version = "x".repeat(101); }, "MANIFEST_INVALID"],
  ["padded version", (v) => { v.manifest.documents.terms_acceptance.version = " v1"; }, "MANIFEST_INVALID"],
  ["control version", (v) => { v.manifest.documents.terms_acceptance.version = "v1\u0085"; }, "MANIFEST_INVALID"],
  ["blank title", (v) => { v.manifest.documents.terms_acceptance.title = ""; }, "MANIFEST_INVALID"],
  ["long title", (v) => { v.manifest.documents.terms_acceptance.title = "x".repeat(121); }, "MANIFEST_INVALID"],
  ["bidi title", (v) => { v.manifest.documents.terms_acceptance.title = "Terms\u202e"; }, "MANIFEST_INVALID"],
  ["draft artifact", (v) => { v.reviewedArtifacts.terms_acceptance.status = "draft"; }, "ARTIFACT_NOT_APPROVED"],
  ["unreviewed artifact", (v) => { v.reviewedArtifacts.terms_acceptance.status = "unreviewed"; }, "ARTIFACT_NOT_APPROVED"],
  ["missing artifact", (v) => { delete v.reviewedArtifacts.promotional_email; }, "ARTIFACTS_INVALID"],
  ["unknown artifact purpose", (v) => { v.reviewedArtifacts[PRIVATE] = {}; }, "ARTIFACTS_INVALID"],
  ["unknown artifact field", (v) => { v.reviewedArtifacts.terms_acceptance.email = PRIVATE; }, "ARTIFACTS_INVALID"],
  ["missing review assertion", (v) => { delete v.reviewedArtifacts.terms_acceptance.status; }, "ARTIFACTS_INVALID"],
  ["stale artifact version", (v) => { v.reviewedArtifacts.terms_acceptance.version = "TEST-ONLY-old"; }, "DOCUMENT_VERSION_STALE"],
  ["stale manifest version", (v) => { v.manifest.documents.terms_acceptance.version = "TEST-ONLY-old"; }, "DOCUMENT_VERSION_STALE"],
  ["coherent old release against newer registry", (v) => { v.bindings.version = "TEST-ONLY-v2"; }, "DOCUMENT_VERSION_STALE"],
  ["stale artifact title", (v) => { v.reviewedArtifacts.terms_acceptance.title = "Test old title"; }, "DOCUMENT_TITLE_STALE"],
  ["coherent old title against changed registry", (v) => { v.bindings.documents.terms_acceptance.title = "Test new title"; }, "DOCUMENT_TITLE_STALE"],
  ["missing artifact bytes", (v) => { v.reviewedArtifacts.terms_acceptance.bytes = undefined; }, "ARTIFACT_BYTES_INVALID"],
  ["empty artifact bytes", (v) => { v.reviewedArtifacts.terms_acceptance.bytes = Buffer.alloc(0); }, "ARTIFACT_BYTES_INVALID"],
  ["string instead of explicit bytes", (v) => { v.reviewedArtifacts.terms_acceptance.bytes = PRIVATE; }, "ARTIFACT_BYTES_INVALID"],
  ["oversized artifact", (v) => { v.reviewedArtifacts.terms_acceptance.bytes = Buffer.alloc(4 * 1024 * 1024 + 1); }, "ARTIFACT_BYTES_INVALID"],
  ["unknown registry field", (v) => { v.bindings.launchReady = true; }, "POLICY_REGISTRY_INVALID"],
  ["missing registry gate", (v) => { delete v.bindings.requiresReview; }, "POLICY_REGISTRY_INVALID"],
  ["truthy registry gate", (v) => { v.bindings.requiresReview = "false"; }, "POLICY_REGISTRY_INVALID"],
  ["unknown registry binding", (v) => { v.bindings.documents.terms_acceptance.content = PRIVATE; }, "POLICY_REGISTRY_INVALID"],
]) {
  test(`fails closed: ${label}`, () => { const value = fixture(); edit(value); refuses(verify(value), code); });
}

for (const href of ["/legal/terms", "/privacy", "/terms/", "/terms?draft=1", "/terms#v1",
  "/%74erms", "//example.test/terms", "https://example.test/terms", " /terms"]) {
  test(`rejects noncanonical terms binding ${href}`, () => {
    const value = fixture(); value.manifest.documents.terms_acceptance.href = href;
    refuses(verify(value), "MANIFEST_HREF_INVALID");
    value.manifest.documents.terms_acceptance.href = "/terms";
    value.reviewedArtifacts.terms_acceptance.href = href;
    refuses(verify(value), "ARTIFACT_HREF_INVALID");
  });
}

test("each document hash is checked, without trimming, Unicode or newline normalization", () => {
  for (const purpose of PURPOSES) {
    for (const transform of [
      (raw) => Buffer.concat([raw, Buffer.from("\n")]),
      (raw) => Buffer.from(raw.toString().replace("\r\n", "\n")),
      (raw) => Buffer.from(raw.toString().normalize("NFD")),
    ]) {
      const value = fixture();
      value.reviewedArtifacts[purpose].bytes = transform(value.reviewedArtifacts[purpose].bytes);
      refuses(verify(value), "DOCUMENT_DIGEST_MISMATCH");
    }
  }
});

test("invalid manifest bytes, encoding, size and JSON fail closed with bounded diagnostics", () => {
  const value = fixture();
  for (const raw of [Buffer.from(`{"private":"${PRIVATE}"`), Buffer.from("null"), Buffer.from("[]"),
    Buffer.from("false"), Buffer.from('"private"'), Buffer.alloc(0), Buffer.alloc(16_385, 32),
    Buffer.from([0xff]), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), encode(value.manifest)])]) {
    refuses(verifyPolicyRelease(inputOf(value, raw), value.bindings), "MANIFEST_INVALID");
  }
  for (const pin of [undefined, "", "A".repeat(64), ` ${sha(encode(value.manifest))}`]) {
    refuses(verifyPolicyRelease({ ...inputOf(value), expectedManifestSha256: pin }, value.bindings), "MANIFEST_DIGEST_REQUIRED");
  }
});

test("duplicate JSON keys, including escaped equivalents, cannot conceal extra status", () => {
  const value = fixture();
  for (const raw of [
    encode(value.manifest).toString().replace('"status":"approved"', '"status":"draft","status":"approved"'),
    encode(value.manifest).toString().replace('"status":"approved"', '"st\\u0061tus":"draft","status":"approved"'),
    encode(value.manifest).toString().replace('"version":"TEST-ONLY-v1"', '"version":"old","version":"TEST-ONLY-v1"'),
  ]) refuses(verifyPolicyRelease(inputOf(value, Buffer.from(raw)), value.bindings), "MANIFEST_INVALID");
});

test("unknown/nonenumerable/symbol/accessor/inherited fields and thrown values are not reported", () => {
  const value = fixture();
  for (const edit of [
    (input) => { input.extra = PRIVATE; },
    (input) => { Object.defineProperty(input, "secret", { value: PRIVATE }); },
    (input) => { input[Symbol(PRIVATE)] = PRIVATE; },
    (input) => { Object.defineProperty(input, "manifestBytes", { enumerable: true, get() { throw new Error(PRIVATE); } }); },
    (input) => { Object.setPrototypeOf(input, { private: PRIVATE }); },
  ]) {
    const input = inputOf(value); edit(input);
    refuses(verifyPolicyRelease(input, value.bindings), "INPUT_INVALID");
  }
  const artifact = value.reviewedArtifacts.terms_acceptance;
  Object.defineProperty(artifact, "bytes", { enumerable: true, get() { throw new Error(PRIVATE); } });
  refuses(verify(value), "ARTIFACTS_INVALID");
});

test("a captured refusal cannot inject a caller-chosen error code or content", () => {
  const value = fixture();
  let refusal;
  try { parseConsentManifest(Buffer.from("{}"), ""); } catch (error) { refusal = error; }
  refusal.code = PRIVATE; refusal.message = PRIVATE;
  const input = new Proxy({}, { getPrototypeOf() { throw refusal; } });
  const result = verifyPolicyRelease(input, value.bindings);
  refuses(result, "MANIFEST_DIGEST_REQUIRED");
});

function cliFixture() {
  const value = fixture();
  const input = inputOf(value);
  const documents = Object.fromEntries(PURPOSES.map((purpose) => {
    const { status, version, href, title } = value.reviewedArtifacts[purpose];
    return [purpose, { status, version, href, title, path: `${purpose}.bin` }];
  }));
  const index = { schemaVersion: 1, documents };
  const files = new Map([["/test/manifest.json", input.manifestBytes], ["/test/artifacts.json", encode(index)],
    ...PURPOSES.map((purpose) => [`/test/${purpose}.bin`, value.reviewedArtifacts[purpose].bytes])]);
  const reads = [];
  const adapters = { registry: () => value.bindings, readBytes: async (path, maximum) => {
    reads.push([path, maximum]);
    if (!files.has(path)) throw new Error(`${PRIVATE}:${path}`);
    return files.get(path);
  } };
  const args = ["--manifest", "/test/manifest.json", "--manifest-sha256", input.expectedManifestSha256,
    "--reviewed-artifacts", "/test/artifacts.json"];
  return { value, input, index, files, reads, adapters, args };
}

test("CLI reads explicit local files once, uses index-relative paths and never claims launch-ready", async () => {
  const f = cliFixture();
  const result = await runCli(f.args, f.adapters);
  assert.equal(result.exitCode, 0);
  assert.deepEqual(result.report, verify(f.value));
  assert.deepEqual(f.reads, [["/test/manifest.json", 16_384], ["/test/artifacts.json", 16_384],
    ...PURPOSES.map((purpose) => [`/test/${purpose}.bin`, 4 * 1024 * 1024])]);
  f.value.bindings.requiresReview = true;
  assert.equal((await runCli(f.args, f.adapters)).exitCode, 1);
});

test("CLI refuses default, unknown, duplicate and incomplete arguments before any file read", async () => {
  for (const change of [() => [], (args) => [...args, "--launch-ready"],
    (args) => ["--unknown", PRIVATE, ...args.slice(2)],
    (args) => ["--manifest", "/test/manifest.json", "--manifest", "/test/manifest.json", ...args.slice(4)],
    (args) => args.slice(0, 4)]) {
    const f = cliFixture();
    const result = await runCli(change(f.args), f.adapters);
    assert.equal(result.exitCode, 1); refuses(result.report, "CLI_ARGUMENTS_INVALID");
    assert.deepEqual(f.reads, []);
  }
});

test("CLI refuses remote/URL paths, missing bytes and invalid review indices without content leakage", async () => {
  for (const remote of ["https://example.test/private", "file:///test/private", "//host/private", "\\\\host\\private"]) {
    const f = cliFixture(); f.args[1] = remote;
    refuses((await runCli(f.args, f.adapters)).report, "LOCAL_PATH_INVALID");
    assert.equal(f.reads.length, 0);
    f.args[1] = "/test/manifest.json";
    f.index.documents.terms_acceptance.path = remote; f.files.set("/test/artifacts.json", encode(f.index));
    refuses((await runCli(f.args, f.adapters)).report, "LOCAL_PATH_INVALID");
    assert.equal(f.reads.length, 2);
  }
  const f = cliFixture(); f.files.delete("/test/promotional_email.bin");
  const result = await runCli(f.args, f.adapters);
  assert.equal(result.exitCode, 1); refuses(result.report, "LOCAL_INPUT_UNAVAILABLE");
  assert.ok(!JSON.stringify(result.report).includes("/test/"));
});

for (const [label, edit, code] of [
  ["unknown index field", (index) => { index.email = PRIVATE; }, "ARTIFACT_INDEX_INVALID"],
  ["unknown descriptor field", (index) => { index.documents.terms_acceptance.email = PRIVATE; }, "ARTIFACT_INDEX_INVALID"],
  ["missing descriptor", (index) => { delete index.documents.privacy_acknowledgement; }, "ARTIFACT_INDEX_INVALID"],
  ["unknown descriptor purpose", (index) => { index.documents[PRIVATE] = {}; }, "ARTIFACT_INDEX_INVALID"],
  ["draft descriptor", (index) => { index.documents.promotional_email.status = "draft"; }, "ARTIFACT_NOT_APPROVED"],
  ["schema drift", (index) => { index.schemaVersion = 2; }, "ARTIFACT_INDEX_INVALID"],
]) {
  test(`CLI rejects ${label} before artifact reads`, async () => {
    const f = cliFixture(); edit(f.index); f.files.set("/test/artifacts.json", encode(f.index));
    refuses((await runCli(f.args, f.adapters)).report, code);
    assert.equal(f.reads.length, 2);
  });
}

test("CLI rejects duplicate index keys and a stale manifest pin before artifact reads", async () => {
  const f = cliFixture();
  f.files.set("/test/artifacts.json", Buffer.from(encode(f.index).toString().replace(
    '"schemaVersion":1', '"schemaVersion":2,"schemaVersion":1')));
  refuses((await runCli(f.args, f.adapters)).report, "ARTIFACT_INDEX_INVALID");
  assert.equal(f.reads.length, 2);
  f.reads.length = 0; f.args[3] = "0".repeat(64);
  refuses((await runCli(f.args, f.adapters)).report, "MANIFEST_DIGEST_MISMATCH");
  assert.equal(f.reads.length, 1);
});

test("CLI never projects hostile error objects or error-code getters", async () => {
  for (const error of [PRIVATE, null, { code: PRIVATE, message: PRIVATE },
    new Proxy(new Error(PRIVATE), { get() { throw new Error(PRIVATE); } })]) {
    const f = cliFixture(); f.adapters.readBytes = async () => { throw error; };
    refuses((await runCli(f.args, f.adapters)).report, "LOCAL_INPUT_UNAVAILABLE");
  }
  const f = cliFixture();
  f.adapters.registry = () => new Proxy({}, { get() { throw new Error(PRIVATE); } });
  refuses((await runCli(f.args, f.adapters)).report, "LOCAL_INPUT_UNAVAILABLE");
});

test("real read adapter refuses a directory and missing path with no native stack/path leak", async () => {
  const f = cliFixture();
  for (const path of [fileURLToPath(new URL(".", import.meta.url)), `${SCRIPT}.does-not-exist`]) {
    f.args[1] = path;
    const result = await runCli(f.args, { registry: () => f.value.bindings });
    refuses(result.report, "LOCAL_INPUT_UNAVAILABLE");
    assert.ok(!JSON.stringify(result.report).includes(path));
  }
});

test("actual web registry projects the three API canonical bindings and remains review-gated", () => {
  assert.deepEqual(CONSENT_HREFS, {
    terms_acceptance: "/terms", privacy_acknowledgement: "/privacy", promotional_email: "/legal/marketing",
  });
  const registry = createRequire(import.meta.url)("../../../src/lib/legal/rewards-policies.ts");
  const bindings = policyBindingsFromRegistry(registry);
  assert.equal(bindings.requiresReview, true);
  assert.equal(bindings.version, registry.REWARDS_POLICY_VERSION);
  for (const [purpose, slug] of PURPOSES.map((purpose, i) => [purpose, ["terms", "privacy", "marketing"][i]])) {
    assert.deepEqual(bindings.documents[purpose], { href: CONSENT_HREFS[purpose], title: registry.REWARDS_POLICIES[slug].title });
  }
});

test("real default CLI is bounded, exits nonzero and cannot return launch-ready from current drafts", () => {
  const value = fixture(); const input = inputOf(value);
  const child = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: {
    REWARDS_MEMBER_CONSENT_DOCUMENTS_JSON: input.manifestBytes.toString(),
    REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256: input.expectedManifestSha256,
    REWARDS_POLICIES_REQUIRE_REVIEW: "false", REWARDS_MEMBER_CONSENTS_ENABLED: "true",
  } });
  assert.equal(child.status, 1); assert.equal(child.stderr, "");
  const result = JSON.parse(child.stdout);
  assert.deepEqual(result, { byteParity: false, launchReady: false,
    codes: ["POLICIES_REQUIRE_REVIEW", "CLI_ARGUMENTS_INVALID", "HUMAN_LEGAL_APPROVAL_NOT_VERIFIED"], digests: {} });
});

test("import guard has no CLI output, registry loading or exit-code side effects", () => {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e",
    `await import(${JSON.stringify(new URL("../policy-release-preflight.mjs", import.meta.url).href)});`],
  { encoding: "utf8", env: {} });
  assert.equal(child.status, 0); assert.equal(child.stdout, ""); assert.equal(child.stderr, "");
});

test("public manifest parser accepts exactly the existing API manifest shape", () => {
  const value = fixture(); const input = inputOf(value);
  assert.deepEqual(parseConsentManifest(input.manifestBytes, input.expectedManifestSha256), value.manifest);
});

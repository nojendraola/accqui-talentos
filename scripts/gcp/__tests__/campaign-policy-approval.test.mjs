import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { CONSENT_HREFS } from "../policy-release-preflight.mjs";
import { PRE_SEND_GATES, SOURCE_PATHS, pendingOwnerDecisionPacket,
  reconcileCampaignApproval, runCli } from "../campaign-policy-approval.mjs";

const sha = (raw) => createHash("sha256").update(raw).digest("hex");
const bytes = (value) => Buffer.from(JSON.stringify(value));
const NOW = Date.parse("2026-10-03T12:00:00.000Z");
const PRIVATE = "SYNTHETIC_PRIVATE_DO_NOT_REPORT";
const SCRIPT = fileURLToPath(new URL("../campaign-policy-approval.mjs", import.meta.url));
// Synthetic assertions, NOT real reviewed policies, rights or supplier contracts.
function fixture() {
  const context = { bindings: { version: "TEST-v1", requiresReview: true, documents: {} },
    sourceSha256: Object.fromEntries(SOURCE_PATHS.map((p) => [p, sha(p)])),
    bundle: { artifactProposals: Object.entries(CONSENT_HREFS).map(([purpose, href]) => ({ purpose, href,
      sourceVersion: "TEST-v1", hash: { draftSha256: sha(`DRAFT:${purpose}`) } })) } };
  const manifest = { schemaVersion: 1, status: "approved", documents: {} };
  const artifacts = {};
  for (const [purpose, href] of Object.entries(CONSENT_HREFS)) {
    const title = `Test ${purpose}`;
    context.bindings.documents[purpose] = { title, href };
    const metadata = { version: "TEST-v1", title, href };
    artifacts[purpose] = { status: "approved", ...metadata, bytes: Buffer.from(`<html>${purpose}</html>`) };
    manifest.documents[purpose] = { ...metadata, sha256: sha(artifacts[purpose].bytes) };
  }
  const template = { version: 1, purpose: "promotional_email", from: "Accqui <hello@mail.accqui.com>",
    replyTo: "support@accqui.com", headers: {
      "List-Unsubscribe": "<https://rewards.example.test/api/unsubscribe?token=SIGNED_UNSUBSCRIBE_TOKEN>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }, subject: "Synthetic test",
    html: '<img src="https://rewards.example.test/logo-lockup-ink-on-white.png"><a href="{{SIGNED_UNSUBSCRIBE_URL}}">Unsubscribe</a>',
    text: "Unsubscribe: {{SIGNED_UNSUBSCRIBE_URL}}" };
  const retention = () => ({ scheduleRef: "test-schedule", trigger: "record-created", durationDays: 17,
    purposeEndReviewRef: null, erasureRef: "test-erasure", exceptionsRef: "test-exceptions" });
  const supplier = () => ({ arrangementReviewRef: "test-arrangement", processingScopeRef: "test-scope",
    transferReviewRef: "test-transfer" });
  const decision = { schemaVersion: 1, status: "owner-reviewed", scope: "rewards-promotional-email-only",
    ownerReviewRef: "test-owner-review", authorityEvidenceRef: "test-authority",
    reviewedAt: "2026-10-03T10:00:00.000Z", expiresAt: "2026-10-03T14:00:00.000Z",
    sourceVersion: context.bindings.version, sourceSha256: { ...context.sourceSha256 },
    manifestSha256: sha(bytes(manifest)), templateSha256: sha(bytes(template)), origin: "https://rewards.example.test",
    retention: { recipient: retention(), consentReceipt: retention(), suppression: retention(), deliveryLog: retention() },
    suppliers: { googleCloud: supplier(), resend: supplier() }, asset: { path: "public/logo-lockup-ink-on-white.png",
      sha256: context.sourceSha256["public/logo-lockup-ink-on-white.png"], rightsEvidenceRef: "test-rights",
      scope: "rewards-promotional-email-only", attributionReviewRef: "test-attribution" }, audienceReviewRef: "test-audience" };
  const revocations = { schemaVersion: 1, version: "test-head-2", checkedAt: "2026-10-03T11:00:00.000Z",
    validUntil: "2026-10-03T13:00:00.000Z", revokedDecisionSha256: [] };
  const f = { context, manifest, artifacts, template, decision, revocations };
  return f;
}
function input(f) {
  const manifestBytes = bytes(f.manifest);
  return { decisionBytes: bytes(f.decision), decisionSha256: sha(bytes(f.decision)),
    revocationsBytes: bytes(f.revocations), revocationsSha256: sha(bytes(f.revocations)),
    revocationVersion: "test-head-2", manifestBytes, manifestSha256: sha(manifestBytes),
    reviewedPolicies: f.artifacts, actualPolicies: structuredClone(f.artifacts),
    reviewedTemplateBytes: bytes(f.template), actualTemplateBytes: bytes(f.template) };
}
function verify(f) { return reconcileCampaignApproval(input(f), f.context, NOW); }
function refused(result, code) {
  assert.equal(result.localEvidenceMatches, false);
  assert.equal(result.sendPermitted, false); assert.equal(result.launchReady, false);
  assert.ok(result.codes.includes(code), JSON.stringify(result));
  assert.ok(!JSON.stringify(result).includes(PRIVATE));
}
test("matching local assertions never certify authority, remove source review or permit sending", () => {
  const f = fixture(); const before = bytes(f);
  const result = verify(f);
  assert.equal(result.localEvidenceMatches, true);
  for (const key of ["ownerAuthorityVerified", "legalCertification", "launchReady", "sendPermitted", "configurationChanged"])
    assert.equal(result[key], false);
  assert.ok(result.codes.includes("POLICIES_REQUIRE_REVIEW"));
  assert.deepEqual(result.remainingGates, PRE_SEND_GATES);
  assert.deepEqual(bytes(f), before);
  f.context.bindings.requiresReview = false;
  assert.equal(verify(f).sendPermitted, false);
});
test("pending packet contains no invented decisions, approved drafts or unrelated product content", () => {
  const result = pendingOwnerDecisionPacket(fixture().context);
  assert.equal(result.status, "PENDING_OWNER_DECISION");
  assert.ok(Object.values(result.ownerDecisions).every((v) => v === null));
  assert.ok(result.draftProposals.every((p) => p.status === "DRAFT" && p.approvedSha256 === null));
  assert.ok(!/Stripe|Events|Careers|bank|property|rent-evidence|recipientEmail/.test(JSON.stringify(result)));
});
for (const [label, edit, code] of [
  ["missing owner decision", f => { f.decision.status = "draft"; }, "OWNER_DECISION_REQUIRED"],
  ["unknown owner data", f => { f.decision.email = PRIVATE; }, "REVIEW_INPUT_INVALID"],
  ["personal owner reference", f => { f.decision.ownerReviewRef = "someone@example.test"; }, "REVIEW_REFERENCE_INVALID"],
  ["missing authority", f => { f.decision.authorityEvidenceRef = null; }, "REVIEW_REFERENCE_INVALID"],
  ["deadline equality", f => { f.decision.expiresAt = new Date(NOW).toISOString(); }, "OWNER_REVIEW_EXPIRED_OR_FUTURE"],
  ["future review", f => { f.decision.reviewedAt = "2026-10-03T12:01:00.000Z"; }, "OWNER_REVIEW_EXPIRED_OR_FUTURE"],
  ["invalid calendar date", f => { f.decision.reviewedAt = "2026-02-30T10:00:00.000Z"; }, "REVIEW_TIME_INVALID"],
  ["stale policy version", f => { f.decision.sourceVersion = "TEST-old"; }, "REVIEW_VERSION_STALE"],
  ["changed source bytes", f => { f.context.sourceSha256[SOURCE_PATHS[1]] = "0".repeat(64); }, "REVIEW_SOURCE_STALE"],
  ["unknown source", f => { f.decision.sourceSha256.other = "0".repeat(64); }, "REVIEW_INPUT_INVALID"],
  ["manifest decision drift", f => { f.decision.manifestSha256 = "0".repeat(64); }, "OWNER_MANIFEST_MISMATCH"],
  ["draft proposal promoted", f => { f.context.bundle.artifactProposals[0].hash.draftSha256 = f.manifest.documents.terms_acceptance.sha256; }, "DRAFT_PROPOSAL_IS_NOT_APPROVED_PAGE_BYTES"],
  ["retention unknown", f => { f.decision.retention.recipient.durationDays = null; }, "RETENTION_DECISION_REQUIRED"],
  ["retention absent", f => { delete f.decision.retention.suppression; }, "REVIEW_INPUT_INVALID"],
  ["retention TTL borrowed", f => { f.decision.retention.suppression.trigger = "unsubscribe-token-expired"; }, "RETENTION_DECISION_REQUIRED"],
  ["supplier arrangement unknown", f => { f.decision.suppliers.resend.arrangementReviewRef = null; }, "REVIEW_REFERENCE_INVALID"],
  ["supplier transfer unknown", f => { f.decision.suppliers.googleCloud.transferReviewRef = ""; }, "REVIEW_REFERENCE_INVALID"],
  ["asset permission unknown", f => { f.decision.asset.rightsEvidenceRef = null; }, "REVIEW_REFERENCE_INVALID"],
  ["asset scope borrowed", f => { f.decision.asset.scope = "all-products"; }, "ASSET_SCOPE_INVALID"],
  ["asset changed", f => { f.decision.asset.sha256 = "0".repeat(64); }, "ASSET_BYTES_STALE"],
  ["audience undecided", f => { f.decision.audienceReviewRef = null; }, "REVIEW_REFERENCE_INVALID"],
  ["revocation head stale", f => { f.revocations.version = "test-head-1"; }, "REVOCATION_VERSION_STALE"],
  ["revocation before review", f => { f.revocations.checkedAt = "2026-10-03T09:00:00.000Z"; }, "REVOCATIONS_STALE_OR_FUTURE"],
  ["revocation future", f => { f.revocations.checkedAt = "2026-10-03T12:01:00.000Z"; }, "REVOCATIONS_STALE_OR_FUTURE"],
  ["revocation expired", f => { f.revocations.validUntil = new Date(NOW).toISOString(); }, "REVOCATIONS_STALE_OR_FUTURE"],
  ["revocation unknown", f => { f.revocations.revokedDecisionSha256 = null; }, "REVOCATIONS_UNKNOWN"],
  ["unknown revocation fields", f => { f.revocations.email = PRIVATE; }, "REVIEW_INPUT_INVALID"],
  ["wrong sender", f => { f.template.from = "Unknown <test@example.test>"; f.decision.templateSha256 = sha(bytes(f.template)); }, "TEMPLATE_SCOPE_INVALID"],
  ["one-click missing", f => { f.template.headers["List-Unsubscribe-Post"] = ""; f.decision.templateSha256 = sha(bytes(f.template)); }, "TEMPLATE_UNSUBSCRIBE_INVALID"],
  ["visible unsubscribe missing", f => { f.template.html = "<html>nothing</html>"; f.decision.templateSha256 = sha(bytes(f.template)); }, "TEMPLATE_UNSUBSCRIBE_INVALID"],
  ["template review drift", f => { f.decision.templateSha256 = "0".repeat(64); }, "TEMPLATE_DIGEST_MISMATCH"],
]) test(`fails closed: ${label}`, () => { const f = fixture(); edit(f); refused(verify(f), code); });

test("renewed template pins cannot admit subjects rejected by the production draft contract", () => {
  for (const subject of [" Synthetic test", "Synthetic test ", "   ",
    "Synthetic\r\nInjected: value", "Synthetic\tvalue", "Synthetic\u0000value", "Synthetic\u007fvalue"]) {
    const f = fixture(); f.template.subject = subject;
    f.decision.templateSha256 = sha(bytes(f.template));
    refused(verify(f), "TEMPLATE_BYTES_INVALID");
  }
});

test("purpose-ended retention requires explicit continuing-purpose review, not invented days", () => {
  const f = fixture(); Object.assign(f.decision.retention.suppression,
    { trigger: "purpose-ended", durationDays: null, purposeEndReviewRef: "test-purpose-review" });
  assert.equal(verify(f).localEvidenceMatches, true);
  f.decision.retention.suppression.purposeEndReviewRef = null;
  refused(verify(f), "REVIEW_REFERENCE_INVALID");
});
test("withdrawn owner decision cannot pass even while deadline remains valid", () => {
  const f = fixture(); f.revocations.revokedDecisionSha256 = [sha(bytes(f.decision))];
  refused(verify(f), "OWNER_DECISION_REVOKED");
});
for (const [label, edit, code] of [
  ["unbound owner bytes", i => { i.decisionBytes = Buffer.concat([i.decisionBytes, Buffer.from(" ")]); }, "OWNER_DECISION_DIGEST_MISMATCH"],
  ["unbound revocation bytes", i => { i.revocationsBytes = Buffer.concat([i.revocationsBytes, Buffer.from(" ")]); }, "REVOCATION_DIGEST_MISMATCH"],
  ["actual page differs", i => { i.actualPolicies.promotional_email.bytes = Buffer.from("tampered"); }, "ACTUAL_PAGE_PARITY_FAILED"],
  ["actual parity forged", i => { i.actualPolicies = { byteParity: true }; }, "ACTUAL_PAGE_PARITY_FAILED"],
  ["reviewed parity forged", i => { i.reviewedPolicies = { byteParity: true }; }, "REVIEWED_POLICY_PARITY_FAILED"],
  ["actual template differs", i => { i.actualTemplateBytes = Buffer.concat([i.actualTemplateBytes, Buffer.from("\n")]); }, "REVIEW_JSON_INVALID"],
  ["missing revocation bytes", i => { i.revocationsBytes = null; }, "REVOCATIONS_UNKNOWN"],
  ["unknown input", i => { i.email = PRIVATE; }, "REVIEW_INPUT_INVALID"],
  ["unknown digest pin", i => { i.decisionSha256 = ""; }, "REVIEW_PIN_INVALID"],
]) test(`rejects ${label}`, () => { const f = fixture(), i = input(f); edit(i); refused(reconcileCampaignApproval(i, f.context, NOW), code); });

test("duplicate JSON, ambiguous formatting, invalid UTF-8 and oversized inputs refuse despite renewed hash", () => {
  for (const change of [raw => Buffer.from(raw.toString().replace('"schemaVersion":1', '"schemaVersion":2,"schemaVersion":1')),
    raw => Buffer.from(raw.toString().replace('"schemaVersion":1', '"schemaVersion":2,"schemaV\\u0065rsion":1')),
    raw => Buffer.concat([raw, Buffer.from("\n")]), () => Buffer.from([0xff]), () => Buffer.alloc(32769)]) {
    const f = fixture(), i = input(f); i.decisionBytes = change(i.decisionBytes); i.decisionSha256 = sha(i.decisionBytes);
    refused(reconcileCampaignApproval(i, f.context, NOW), "REVIEW_JSON_INVALID");
  }
});
test("accessors, proxy traps and arbitrary thrown details cannot leak or forge parity", () => {
  const f = fixture(); let invoked = false;
  const i = input(f);
  Object.defineProperty(i, "decisionBytes", { enumerable: true, get() { invoked = true; throw Error(PRIVATE); } });
  refused(reconcileCampaignApproval(i, f.context, NOW), "REVIEW_INPUT_INVALID");
  assert.equal(invoked, false);
  refused(reconcileCampaignApproval(new Proxy({}, { getPrototypeOf() { throw Error(PRIVATE); } }), f.context, NOW), "REVIEW_INPUT_INVALID");
});
test("unknown context is fail-closed rather than throwing or borrowing a review gate", () => {
  const f = fixture();
  for (const context of [null, {}, new Proxy({}, { getPrototypeOf() { throw Error(PRIVATE); } })])
    refused(reconcileCampaignApproval(input(f), context, NOW), "REVIEW_CONTEXT_INVALID");
  f.context.bindings.requiresReview = "false";
  refused(verify(f), "REVIEW_CONTEXT_INVALID");
});
test("machine-readable contract agrees with exact gates, source paths and no-send invariants", async () => {
  const contract = JSON.parse(await readFile(new URL("../../../docs/compliance/campaign-policy-approval-v2.contract.json", import.meta.url), "utf8"));
  assert.deepEqual(contract.sourcePaths, SOURCE_PATHS);
  assert.deepEqual(contract.preSendGates, PRE_SEND_GATES);
  assert.deepEqual(contract.canonicalPurposes, CONSENT_HREFS);
  const result = verify(fixture());
  for (const key of ["ownerAuthorityVerified", "legalCertification", "launchReady", "sendPermitted", "configurationChanged"])
    assert.equal(result[key], contract.invariants[key]);
  assert.equal(contract.invariants.cliExitCode, 1);
  assert.equal(contract.decision.retentionDurationDays.default, null);
});

function cliFixture() {
  const f = fixture(), i = input(f), root = "/test/evidence";
  const files = new Map();
  const add = (name, raw) => files.set(`${root}/campaign-${name}.json`, raw);
  add("decision", i.decisionBytes); add("revocations", i.revocationsBytes); add("manifest", i.manifestBytes);
  add("reviewed-template", i.reviewedTemplateBytes); add("actual-template", i.actualTemplateBytes);
  for (const kind of ["reviewed", "actual"]) {
    const documents = {};
    for (const [purpose, artifact] of Object.entries(f.artifacts)) {
      const { bytes: raw, ...metadata } = artifact;
      const path = `campaign-${kind}-${purpose.replaceAll("_", "-")}.html`;
      documents[purpose] = { ...metadata, path }; files.set(`${root}/${path}`, raw);
    }
    add(`${kind}-pages`, bytes({ schemaVersion: 1, documents }));
  }
  const reads = [];
  const adapters = { context: async () => f.context, directory: async p => p, now: () => NOW,
    readBytes: async p => { reads.push(p); if (!files.has(p)) throw Error(PRIVATE); return files.get(p); } };
  const args = ["--evidence-dir", root, "--manifest-sha256", i.manifestSha256,
    "--decision-sha256", i.decisionSha256, "--revocations-sha256", i.revocationsSha256,
    "--revocation-version", i.revocationVersion];
  return { ...f, root, files, reads, adapters, args };
}
test("CLI reuses real policy preflight twice, caches exact bytes, remains nonzero and readonly", async () => {
  const f = cliFixture(); const result = await runCli(f.args, f.adapters);
  assert.equal(result.report.localEvidenceMatches, true); assert.equal(result.exitCode, 1);
  assert.equal(new Set(f.reads).size, f.reads.length);
  assert.equal(f.reads.length, 13);
  f.files.set(`${f.root}/campaign-actual-promotional-email.html`, Buffer.from("tampered"));
  refused((await runCli(f.args, f.adapters)).report, "ACTUAL_PAGE_PARITY_FAILED");
});
test("CLI refuses draft policy bytes rather than approving draft proposal hashes", async () => {
  const f = cliFixture();
  f.context.bundle.artifactProposals[0].hash.draftSha256 = f.manifest.documents.terms_acceptance.sha256;
  refused((await runCli(f.args, f.adapters)).report, "DRAFT_PROPOSAL_IS_NOT_APPROVED_PAGE_BYTES");
});
test("CLI requires separate exact reviewed/actual artifact filenames; paths cannot widen reads", async () => {
  for (const path of ["campaign-reviewed-terms-acceptance.html", "/etc/passwd", "../.env", "https://example.test/x", "campaign-unknown.html"]) {
    const f = cliFixture(); const key = `${f.root}/campaign-actual-pages.json`;
    const index = JSON.parse(f.files.get(key)); index.documents.terms_acceptance.path = path;
    f.files.set(key, bytes(index));
    refused((await runCli(f.args, f.adapters)).report, "INDEPENDENT_PAGE_ARTIFACT_REQUIRED");
    assert.ok(!f.reads.some(p => p.includes(path) && p !== `${f.root}/campaign-reviewed-terms-acceptance.html`));
  }
});
test("missing or malformed bounded CLI arguments cause no evidence reads", async () => {
  for (const change of [a => a.slice(0, -2), a => [...a, "--send", "true"],
    a => ["--unknown", PRIVATE, ...a.slice(2)], a => [...a.slice(0, 2), ...a.slice(0, 2), ...a.slice(4)]]) {
    const f = cliFixture(); refused((await runCli(change(f.args), f.adapters)).report, "CLI_ARGUMENTS_INVALID");
    assert.equal(f.reads.length, 0);
  }
});
test("invalid owner data blocks descriptor-controlled IO and arbitrary errors are not logged", async () => {
  const f = cliFixture(); f.files.set(`${f.root}/campaign-decision.json`, Buffer.from(PRIVATE));
  refused((await runCli(f.args, f.adapters)).report, "OWNER_DECISION_DIGEST_MISMATCH");
  assert.equal(f.reads.length, 2);
  f.adapters.readBytes = async () => { throw { code: PRIVATE }; };
  refused((await runCli(f.args, f.adapters)).report, "LOCAL_INPUT_UNAVAILABLE");
});
test("real IO rejects symlink files/directories and non-regular input without exposing paths", async () => {
  // Use a real /private path: macOS /tmp is a symlink and is intentionally refused.
  const root = await mkdtemp(join(tmpdir().replace(/^\/var\//, "/private/var/"), "campaign-evidence-"));
  try {
    const f = cliFixture(); f.args[1] = root;
    await writeFile(join(root, "synthetic.txt"), PRIVATE);
    await symlink(join(root, "synthetic.txt"), join(root, "campaign-decision.json"));
    const adapters = { context: f.adapters.context, now: f.adapters.now };
    refused((await runCli(f.args, adapters)).report, "LOCAL_INPUT_UNAVAILABLE");
    await symlink(root, join(root, "linked")); f.args[1] = join(root, "linked");
    refused((await runCli(f.args, adapters)).report, "EVIDENCE_DIRECTORY_INVALID");
    for (const path of ["/", "/tmp", "https://example.test", "/test/.aws", "/test/../evidence"]) {
      f.args[1] = path; assert.equal((await runCli(f.args, adapters)).report.localEvidenceMatches, false);
    }
  } finally { await rm(root, { recursive: true }); }
});
test("real CLI ignores activation-shaped environment and emits bounded pending facts only", () => {
  const child = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: {
    REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED: "true", REWARDS_POLICIES_REQUIRE_REVIEW: "false" } });
  assert.equal(child.status, 1); assert.equal(child.stderr, "");
  assert.ok(child.stdout.length < 12000);
  const result = JSON.parse(child.stdout);
  assert.equal(result.status, "PENDING_OWNER_DECISION");
  assert.ok(result.codes.includes("POLICIES_REQUIRE_REVIEW")); assert.equal(result.sendPermitted, false);
});
test("module import is silent and does not load source or change exit state", () => {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e",
    `await import(${JSON.stringify(new URL("../campaign-policy-approval.mjs", import.meta.url).href)});`], { env: {}, encoding: "utf8" });
  assert.equal(child.status, 0); assert.equal(child.stdout, ""); assert.equal(child.stderr, "");
});

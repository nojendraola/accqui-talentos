#!/usr/bin/env node
/** Local evidence reconciliation only. No environment, credentials, network,
 * writes, activation, legal certification or recipient/send capability. Node 22.
 * See docs/compliance/campaign-policy-approval-v2.md for the bounded input contract.
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { types } from "node:util";
import { buildPolicyOwnerReviewBundle } from "./policy-owner-review-bundle.mjs";
import { CONSENT_HREFS, parseConsentManifest, policyBindingsFromRegistry,
  runCli as policyPreflight, verifyPolicyRelease } from "./policy-release-preflight.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SHA = /^[a-f0-9]{64}$/;
const REF = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const PURPOSES = Object.keys(CONSENT_HREFS);
export const SOURCE_PATHS = Object.freeze([
  "src/lib/legal/rewards-policies.ts", "src/lib/email/rewards-promotional-template.ts",
  "src/lib/email/templates.ts", "src/lib/messaging/rewards-campaign-producer.ts",
  "src/lib/messaging/marketing-dispatch.ts", "src/lib/messaging/marketing-unsubscribe.ts",
  "src/lib/messaging/rewards-campaign-admin.ts", "public/logo-lockup-ink-on-white.png",
]);
export const PRE_SEND_GATES = Object.freeze([
  "MAIN_ACTUAL_OWNER_AUTHORITY_AND_PUBLICATION_REVIEW",
  "CURRENT_REVIEW_DEADLINE_AND_FRESH_REVOCATION_CHECK",
  "ACTUAL_PAGE_AND_PRODUCTION_RENDER_PROVENANCE",
  "EXACT_DEFAULT_OFF_CONFIGURATION_AND_APPROVED_PROVIDER_SENDER",
  "FRESH_GCP_SUPERADMIN_AND_EXPLICIT_SEND_CONFIRMATION",
  "SERVER_RESOLVED_CURRENT_UUID_UID_VERIFIED_EMAIL_BINDING",
  "FRESH_CURRENT_MANIFEST_BOUND_PROMOTIONAL_CONSENT",
  "SUPPRESSION_BEFORE_AND_AFTER_PERMISSION_AND_ON_EVERY_RETRY",
  "CURRENT_REVIEWED_TEMPLATE_AND_NO_UNREVIEWED_OVERRIDE",
  "VISIBLE_RECIPIENT_BOUND_SIGNED_UNSUBSCRIBE_AND_ONE_CLICK_HEADERS",
  "AUDIENCE_VOLUME_AND_HOSTED_OUTBOX_ACCEPTANCE",
]);
const failureCodes = new WeakMap();
function need(condition, code) {
  if (!condition) { const error = new Error(code); failureCodes.set(error, code); throw error; }
}
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function record(value, keys, code = "REVIEW_INPUT_INVALID") {
  need(value && typeof value === "object" && !types.isProxy(value)
    && Object.getPrototypeOf(value) === Object.prototype, code);
  const own = Reflect.ownKeys(value);
  need(own.length === keys.length && own.every((key) => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && keys.includes(key) && property?.enumerable
      && Object.hasOwn(property, "value");
  }), code);
  return value;
}
function rawBytes(value, maximum, code) {
  need(!types.isProxy(value) && value instanceof Uint8Array
    && value.byteLength > 0 && value.byteLength <= maximum, code);
  return Buffer.from(value);
}
function canonicalJson(value, maximum = 32768) {
  const raw = rawBytes(value, maximum, "REVIEW_JSON_INVALID");
  let parsed;
  try { parsed = JSON.parse(raw.toString("utf8")); } catch { need(false, "REVIEW_JSON_INVALID"); }
  // Compact JSON only: duplicate/escaped duplicate keys, BOM, invalid UTF-8,
  // number ambiguity and whitespace transformations cannot conceal a decision.
  need(Buffer.from(JSON.stringify(parsed)).equals(raw), "REVIEW_JSON_INVALID");
  return parsed;
}
function pin(value) { need(typeof value === "string" && SHA.test(value), "REVIEW_PIN_INVALID"); }
function ref(value) { need(typeof value === "string" && REF.test(value), "REVIEW_REFERENCE_INVALID"); }
function instant(value) {
  need(typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "REVIEW_TIME_INVALID");
  return Date.parse(value);
}
function report(codes, localEvidenceMatches = false, digests = {}) {
  return { schemaVersion: 1, status: localEvidenceMatches ? "LOCAL_EVIDENCE_MATCHES" : "BLOCKED",
    localEvidenceMatches, ownerAuthorityVerified: false, legalCertification: false,
    launchReady: false, sendPermitted: false, configurationChanged: false,
    codes: [...new Set([...codes, "OWNER_AUTHORITY_NOT_AUTHENTICATED", "NOT_A_SEND_PERMIT"])],
    digests, remainingGates: [...PRE_SEND_GATES] };
}

export function pendingOwnerDecisionPacket(context) {
  const bundle = context.bundle;
  return { ...report(["OWNER_DECISIONS_PENDING", ...(context.bindings.requiresReview
    ? ["POLICIES_REQUIRE_REVIEW"] : [])]), status: "PENDING_OWNER_DECISION",
  scope: "rewards-promotional-email-only", sourceVersion: context.bindings.version,
  sourceSha256: context.sourceSha256,
  draftProposals: bundle.artifactProposals.map(({ purpose, href, sourceVersion, hash }) =>
    ({ purpose, href, sourceVersion, status: "DRAFT", draftSha256: hash.draftSha256,
      approvedSha256: null, actualPageArtifactSha256: null })),
  knownPlatform: { identity: "GCP Identity Platform", storage: "Cloud SQL",
    emailSupplier: "Resend", templateKey: "rewards-promotion-v1",
    sender: "Accqui <hello@mail.accqui.com>", replyTo: "support@accqui.com",
    asset: "public/logo-lockup-ink-on-white.png", supplierAgreementVerified: false, assetRightsVerified: false },
  ownerDecisions: { ownerReviewRef: null, authorityEvidenceRef: null, reviewedAt: null, expiresAt: null,
    canonicalManifestSha256: null, reviewedTemplateSha256: null,
    recipientRetention: null, consentReceiptRetention: null, suppressionRetention: null,
    deliveryLogRetention: null, googleCloudArrangementAndTransferReview: null,
    resendArrangementAndTransferReview: null, exactLogoRightsScope: null,
    audienceAndVolumeDecision: null, revocationSnapshot: null },
  notice: "DRAFT proposals are not approved page artifacts. No retention periods, supplier agreements, asset licences or commercial decisions are inferred. Owner assertions and local parity are not legal authority or hosted proof." };
}

function checkDecision(decision, context, now) {
  record(decision, ["schemaVersion", "status", "scope", "ownerReviewRef", "authorityEvidenceRef",
    "reviewedAt", "expiresAt", "sourceVersion", "sourceSha256", "manifestSha256", "templateSha256",
    "origin", "retention", "suppliers", "asset", "audienceReviewRef"]);
  need(decision.schemaVersion === 1 && decision.status === "owner-reviewed"
    && decision.scope === "rewards-promotional-email-only", "OWNER_DECISION_REQUIRED");
  for (const key of ["ownerReviewRef", "authorityEvidenceRef", "audienceReviewRef"]) ref(decision[key]);
  need(instant(decision.reviewedAt) <= now && now < instant(decision.expiresAt)
    && instant(decision.reviewedAt) < instant(decision.expiresAt), "OWNER_REVIEW_EXPIRED_OR_FUTURE");
  need(decision.sourceVersion === context.bindings.version, "REVIEW_VERSION_STALE");
  record(decision.sourceSha256, SOURCE_PATHS);
  for (const path of SOURCE_PATHS) {
    pin(decision.sourceSha256[path]);
    need(decision.sourceSha256[path] === context.sourceSha256[path], "REVIEW_SOURCE_STALE");
  }
  pin(decision.manifestSha256); pin(decision.templateSha256);
  let origin;
  try { origin = new URL(decision.origin); } catch { need(false, "TEMPLATE_ORIGIN_INVALID"); }
  need(origin.protocol === "https:" && origin.origin === decision.origin
    && !origin.username && !origin.password, "TEMPLATE_ORIGIN_INVALID");
  record(decision.retention, ["recipient", "consentReceipt", "suppression", "deliveryLog"]);
  for (const rule of Object.values(decision.retention)) {
    record(rule, ["scheduleRef", "trigger", "durationDays", "purposeEndReviewRef", "erasureRef", "exceptionsRef"]);
    for (const key of ["scheduleRef", "erasureRef", "exceptionsRef"]) ref(rule[key]);
    need(["record-created", "account-closed", "consent-withdrawn", "delivery-complete", "purpose-ended"]
      .includes(rule.trigger), "RETENTION_DECISION_REQUIRED");
    if (rule.trigger === "purpose-ended") {
      need(rule.durationDays === null, "RETENTION_DECISION_REQUIRED"); ref(rule.purposeEndReviewRef);
    } else need(Number.isSafeInteger(rule.durationDays) && rule.durationDays >= 0
      && rule.durationDays <= 36500 && rule.purposeEndReviewRef === null, "RETENTION_DECISION_REQUIRED");
  }
  record(decision.suppliers, ["googleCloud", "resend"]);
  for (const supplier of Object.values(decision.suppliers)) {
    record(supplier, ["arrangementReviewRef", "processingScopeRef", "transferReviewRef"]);
    for (const value of Object.values(supplier)) ref(value);
  }
  record(decision.asset, ["path", "sha256", "rightsEvidenceRef", "scope", "attributionReviewRef"]);
  need(decision.asset.path === "public/logo-lockup-ink-on-white.png"
    && decision.asset.scope === "rewards-promotional-email-only", "ASSET_SCOPE_INVALID");
  pin(decision.asset.sha256);
  need(decision.asset.sha256 === context.sourceSha256[decision.asset.path], "ASSET_BYTES_STALE");
  ref(decision.asset.rightsEvidenceRef); ref(decision.asset.attributionReviewRef);
}
function checkTemplate(bytes, decision) {
  const template = canonicalJson(bytes, 65536);
  const fields = ["version", "purpose", "from", "replyTo", "headers", "subject", "html", "text"];
  record(template, fields);
  need(Object.keys(template).join(",") === fields.join(","), "TEMPLATE_SCOPE_INVALID");
  need(template.version === 1 && template.purpose === "promotional_email"
    && template.from === "Accqui <hello@mail.accqui.com>" && template.replyTo === "support@accqui.com",
  "TEMPLATE_SCOPE_INVALID");
  record(template.headers, ["List-Unsubscribe", "List-Unsubscribe-Post"]);
  need(Object.keys(template.headers).join(",") === "List-Unsubscribe,List-Unsubscribe-Post", "TEMPLATE_UNSUBSCRIBE_INVALID");
  need(template.headers["List-Unsubscribe"] === `<${decision.origin}/api/unsubscribe?token=SIGNED_UNSUBSCRIBE_TOKEN>`
    && template.headers["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click", "TEMPLATE_UNSUBSCRIBE_INVALID");
  for (const [key, max] of [["subject", 160], ["html", 32768], ["text", 8192]]) {
    need(typeof template[key] === "string" && template[key].length > 0 && template[key].length <= max
      && template[key].isWellFormed(), "TEMPLATE_BYTES_INVALID");
  }
  // A matching pin cannot make a subject valid that campaignDraft refuses.
  need(template.subject === template.subject.trim() && !/[\x00-\x1f\x7f]/u.test(template.subject),
    "TEMPLATE_BYTES_INVALID");
  need(template.html.includes('href="{{SIGNED_UNSUBSCRIBE_URL}}"')
    && template.text.includes("{{SIGNED_UNSUBSCRIBE_URL}}")
    && template.html.includes(`${decision.origin}/logo-lockup-ink-on-white.png`), "TEMPLATE_UNSUBSCRIBE_INVALID");
  need(digest(bytes) === decision.templateSha256, "TEMPLATE_DIGEST_MISMATCH");
}

/** Verifies supplied assertions, not their authority. Never exports a capability.
 * BOTH policy collections contain actual bytes, not trusted parity booleans.
 */
export function reconcileCampaignApproval(input, context, now = Date.now()) {
  const codes = [];
  try {
    record(context, ["bindings", "sourceSha256", "bundle"], "REVIEW_CONTEXT_INVALID");
    record(context.bindings, ["version", "requiresReview", "documents"], "REVIEW_CONTEXT_INVALID");
    need(typeof context.bindings.requiresReview === "boolean", "REVIEW_CONTEXT_INVALID");
    if (context.bindings.requiresReview) codes.push("POLICIES_REQUIRE_REVIEW");
    record(context.sourceSha256, SOURCE_PATHS, "REVIEW_CONTEXT_INVALID");
    for (const value of Object.values(context.sourceSha256)) pin(value);
    record(input, ["decisionBytes", "decisionSha256", "revocationsBytes", "revocationsSha256",
      "revocationVersion", "manifestBytes", "manifestSha256", "reviewedPolicies", "actualPolicies",
      "reviewedTemplateBytes", "actualTemplateBytes"]);
    need(Number.isSafeInteger(now), "REVIEW_TIME_INVALID");
    for (const key of ["decisionSha256", "revocationsSha256", "manifestSha256"]) pin(input[key]);
    const decisionBytes = rawBytes(input.decisionBytes, 32768, "REVIEW_JSON_INVALID");
    need(digest(decisionBytes) === input.decisionSha256, "OWNER_DECISION_DIGEST_MISMATCH");
    const decision = canonicalJson(decisionBytes);
    checkDecision(decision, context, now);
    need(decision.manifestSha256 === input.manifestSha256, "OWNER_MANIFEST_MISMATCH");
    const manifest = parseConsentManifest(input.manifestBytes, input.manifestSha256);
    const draftDigests = new Set(context.bundle.artifactProposals.map((p) => p.hash.draftSha256));
    for (const purpose of PURPOSES) need(!draftDigests.has(manifest.documents[purpose].sha256),
      "DRAFT_PROPOSAL_IS_NOT_APPROVED_PAGE_BYTES");
    const revocationsBytes = rawBytes(input.revocationsBytes, 32768, "REVOCATIONS_UNKNOWN");
    need(digest(revocationsBytes) === input.revocationsSha256, "REVOCATION_DIGEST_MISMATCH");
    const revocations = canonicalJson(revocationsBytes);
    record(revocations, ["schemaVersion", "version", "checkedAt", "validUntil", "revokedDecisionSha256"]);
    ref(input.revocationVersion);
    need(revocations.schemaVersion === 1 && revocations.version === input.revocationVersion, "REVOCATION_VERSION_STALE");
    need(instant(revocations.checkedAt) >= instant(decision.reviewedAt)
      && instant(revocations.checkedAt) <= now && now < instant(revocations.validUntil), "REVOCATIONS_STALE_OR_FUTURE");
    const revoked = revocations.revokedDecisionSha256;
    need(Array.isArray(revoked) && revoked.length <= 100 && revoked.every((p) => typeof p === "string" && SHA.test(p))
      && new Set(revoked).size === revoked.length, "REVOCATIONS_UNKNOWN");
    need(!revoked.includes(input.decisionSha256), "OWNER_DECISION_REVOKED");
    for (const [key, code] of [["reviewedPolicies", "REVIEWED_POLICY_PARITY_FAILED"],
      ["actualPolicies", "ACTUAL_PAGE_PARITY_FAILED"]]) {
      const result = verifyPolicyRelease({ manifestBytes: input.manifestBytes,
        expectedManifestSha256: input.manifestSha256, reviewedArtifacts: input[key] }, context.bindings);
      need(result.byteParity === true, code);
    }
    checkTemplate(input.reviewedTemplateBytes, decision);
    checkTemplate(input.actualTemplateBytes, decision);
    need(Buffer.from(input.reviewedTemplateBytes).equals(Buffer.from(input.actualTemplateBytes)), "TEMPLATE_DIGEST_MISMATCH");
    return report([...codes, "LOCAL_ASSERTION_AND_ARTIFACT_PARITY_VERIFIED"], true,
      { decision: input.decisionSha256, manifest: input.manifestSha256,
        revocations: input.revocationsSha256, template: decision.templateSha256 });
  } catch (error) { return report([...codes, failureCodes.get(error) ?? "REVIEW_INPUT_INVALID"]); }
}

async function readRegular(path, maximum) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    need((await file.stat()).isFile(), "LOCAL_INPUT_UNAVAILABLE");
    const bytes = Buffer.alloc(maximum + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = await file.read(bytes, length, bytes.length - length, null);
      if (!read.bytesRead) break;
      length += read.bytesRead;
    }
    need(length > 0 && length <= maximum, "LOCAL_INPUT_UNAVAILABLE");
    return bytes.subarray(0, length);
  } finally { await file.close(); }
}
async function loadContext() {
  const registry = createRequire(import.meta.url)("../../src/lib/legal/rewards-policies.ts");
  return { bindings: policyBindingsFromRegistry(registry),
    bundle: buildPolicyOwnerReviewBundle({ version: registry.REWARDS_POLICY_VERSION,
      requiresReview: registry.REWARDS_POLICIES_REQUIRE_REVIEW, policies: registry.REWARDS_POLICIES }),
    sourceSha256: Object.fromEntries(await Promise.all(SOURCE_PATHS.map(async (path) =>
      [path, digest(await readRegular(join(ROOT, path), 1048576))]))) };
}
async function safeDirectory(path) {
  need(typeof path === "string" && path.length <= 4096 && isAbsolute(path)
    && !/[\x00-\x1f\\]/.test(path) && !path.includes(":") && !path.startsWith("//"), "EVIDENCE_DIRECTORY_INVALID");
  const parts = path.split(sep).filter(Boolean);
  need(parts.length >= 2 && !parts.some((p) => p === "." || p === ".." || p.startsWith(".")), "EVIDENCE_DIRECTORY_INVALID");
  let current = sep;
  for (const part of parts) {
    current = join(current, part);
    need((await lstat(current)).isDirectory(), "EVIDENCE_DIRECTORY_INVALID");
  }
  return resolve(path);
}

/** No args: pending packet. Review: fixed files inside an explicitly selected,
 * non-hidden evidence directory. Explicit pins are supplied outside those files.
 * Existing preflight handles canonical manifest and all policy artifact metadata.
 */
export async function runCli(argv, { context = loadContext, directory = safeDirectory,
  readBytes = readRegular, now = Date.now } = {}) {
  let current;
  try {
    need(Array.isArray(argv) && !types.isProxy(argv), "CLI_ARGUMENTS_INVALID");
    current = await context();
    if (argv.length === 0) return { exitCode: 1, report: pendingOwnerDecisionPacket(current) };
    const flags = ["--evidence-dir", "--manifest-sha256", "--decision-sha256", "--revocations-sha256", "--revocation-version"];
    need(argv.length === flags.length * 2, "CLI_ARGUMENTS_INVALID");
    const options = {};
    for (let i = 0; i < argv.length; i += 2) {
      need(flags.includes(argv[i]) && !Object.hasOwn(options, argv[i]), "CLI_ARGUMENTS_INVALID");
      options[argv[i]] = argv[i + 1];
    }
    for (const key of flags.slice(1, 4)) pin(options[key]);
    ref(options["--revocation-version"]);
    const root = await directory(options["--evidence-dir"]);
    const cache = new Map();
    const read = async (path, max) => {
      // Existing preflight cannot widen reads to absolute external files,
      // nested directories, hidden credential paths, URLs, FIFOs or symlinks.
      need(dirname(path) === root && /^campaign-[a-z0-9-]{1,80}\.(json|html|txt|bin)$/.test(path.slice(root.length + 1)),
        "EVIDENCE_PATH_INVALID");
      if (!cache.has(path)) cache.set(path, rawBytes(await readBytes(path, max), max, "LOCAL_INPUT_UNAVAILABLE"));
      return rawBytes(cache.get(path), max, "LOCAL_INPUT_UNAVAILABLE");
    };
    const local = (name) => join(root, `campaign-${name}.json`);
    const decisionBytes = await read(local("decision"), 32768);
    const revocationsBytes = await read(local("revocations"), 32768);
    // Refuse malformed decisions BEFORE any descriptor-controlled artifact I/O.
    need(digest(decisionBytes) === options["--decision-sha256"], "OWNER_DECISION_DIGEST_MISMATCH");
    checkDecision(canonicalJson(decisionBytes), current, now());
    const policies = async (kind) => {
      const index = canonicalJson(await read(local(`${kind}-pages`), 16384), 16384);
      record(index, ["schemaVersion", "documents"]);
      record(index.documents, PURPOSES);
      for (const purpose of PURPOSES) {
        const item = record(index.documents[purpose], ["status", "version", "href", "title", "path"]);
        need(typeof item.path === "string"
          && new RegExp(`^campaign-${kind}-${purpose.replaceAll("_", "-")}\\.(html|txt|bin)$`).test(item.path),
        "INDEPENDENT_PAGE_ARTIFACT_REQUIRED");
      }
      const result = (await policyPreflight([
        "--manifest", local("manifest"), "--manifest-sha256", options["--manifest-sha256"],
        "--reviewed-artifacts", local(`${kind}-pages`),
      ], { registry: () => current.bindings, readBytes: read })).report;
      need(result.byteParity, kind === "actual" ? "ACTUAL_PAGE_PARITY_FAILED" : "REVIEWED_POLICY_PARITY_FAILED");
      return Object.fromEntries(PURPOSES.map((purpose) => {
        const { path, ...metadata } = index.documents[purpose];
        return [purpose, { ...metadata, bytes: cache.get(join(root, path)) }];
      }));
    };
    const result = reconcileCampaignApproval({ decisionBytes,
      decisionSha256: options["--decision-sha256"], revocationsBytes,
      revocationsSha256: options["--revocations-sha256"], revocationVersion: options["--revocation-version"],
      manifestBytes: await read(local("manifest"), 16384), manifestSha256: options["--manifest-sha256"],
      reviewedPolicies: await policies("reviewed"), actualPolicies: await policies("actual"),
      reviewedTemplateBytes: await read(local("reviewed-template"), 65536),
      actualTemplateBytes: await read(local("actual-template"), 65536),
    }, current, now());
    // A matching report is useful preparation, not permission. Always nonzero.
    return { exitCode: 1, report: result };
  } catch (error) {
    return { exitCode: 1, report: report([...(current?.bindings.requiresReview ? ["POLICIES_REQUIRE_REVIEW"] : []),
      failureCodes.get(error) ?? "LOCAL_INPUT_UNAVAILABLE"]) };
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await runCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(result.report)}\n`);
  process.exitCode = result.exitCode;
}

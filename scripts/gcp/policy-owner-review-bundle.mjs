#!/usr/bin/env node

/** Offline owner-review material, NEVER an approved manifest or release proof.
 * Node 22: node scripts/gcp/policy-owner-review-bundle.mjs
 * No arguments, environment configuration, writes or network. The CLI imports
 * only the existing dependency-free TS registry and emits JSON to stdout.
 * buildPolicyOwnerReviewBundle({version, requiresReview, policies}) is pure.
 * Its strict input is policy copy, never accounts, receipts or runtime data.
 *
 * Proposed artifact serialization (accqui-policy-json-utf8-v1): JSON.stringify
 * with no replacer/indentation of {sourceVersion,title,summary,sections}, in that
 * key order. Sections use {id,title,paragraphs}, in that key order. Section and
 * paragraph order and every string are preserved exactly; no trimming, Unicode
 * normalization, HTML rendering or newline conversion. Encode the resulting
 * string as UTF-8, without BOM or trailing newline. SHA-256 covers those bytes.
 * The CLI's final LF is outside every artifact. These are DRAFT proposals of
 * bytes an owner could review, NOT the current /terms or /privacy page bytes.
 * Approval, actual publication and reconciliation need independent evidence.
 */

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { types } from "node:util";

export const BUNDLE_LIMITS = Object.freeze({
  documents: 8, sectionsPerDocument: 32, paragraphsPerSection: 32,
  versionCharacters: 100, titleCharacters: 120, summaryCharacters: 1_000,
  sectionIdCharacters: 64, paragraphCharacters: 8_192,
  artifactUtf8Bytes: 65_536, registryUtf8Bytes: 524_288, bundleUtf8Bytes: 1_048_576,
});
const SLUGS = Object.freeze([
  "accessibility", "company-information", "content-standards", "cookies",
  "marketing", "privacy", "refunds", "terms",
]);
const CONSENTS = Object.freeze([
  Object.freeze({ purpose: "terms_acceptance", slug: "terms", href: "/terms" }),
  Object.freeze({ purpose: "privacy_acknowledgement", slug: "privacy", href: "/privacy" }),
  Object.freeze({ purpose: "promotional_email", slug: "marketing", href: "/legal/marketing" }),
]);
const REGISTRY_PATH = "src/lib/legal/rewards-policies.ts";
const CONTINUATION_PATH = "docs/compliance/policy-controls-continuation-2026-10-02.md";
const DECISIONS_PATH = "docs/DECISIONS.md";
const SERIALIZATION_ID = "accqui-policy-json-utf8-v1";
const DRAFT_NOTICE = "DRAFT hash of proposed review bytes only; not an approved or published digest, legal certification, or published-page parity proof.";

class InvalidRegistry extends Error {
  constructor() { super("POLICY_REGISTRY_INVALID"); }
}
function requireCondition(condition) {
  if (!condition) throw new InvalidRegistry();
}

function record(value, fields) {
  requireCondition(value !== null && typeof value === "object" && !types.isProxy(value));
  const prototype = Object.getPrototypeOf(value);
  requireCondition(prototype === Object.prototype || prototype === null);
  const keys = Reflect.ownKeys(value);
  requireCondition(keys.length === fields.length && keys.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && fields.includes(key)
      && descriptor?.enumerable === true && Object.hasOwn(descriptor, "value");
  }));
  return value;
}

function list(value, maximum) {
  requireCondition(Array.isArray(value) && !types.isProxy(value)
    && Object.getPrototypeOf(value) === Array.prototype
    && value.length > 0 && value.length <= maximum);
  const keys = Reflect.ownKeys(value);
  requireCondition(keys.length === value.length + 1 && keys.every((key) => {
    if (key === "length") return true;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && /^(0|[1-9][0-9]*)$/.test(key)
      && Number(key) < value.length && descriptor?.enumerable === true
      && Object.hasOwn(descriptor, "value");
  }));
  return value;
}

function text(value, maximum, multiline = false) {
  // Check code units/bytes before allocating a code-point iterator. Lone
  // surrogates are refused, never silently replaced by the UTF-8 encoder.
  requireCondition(typeof value === "string" && value.length > 0
    && value.length <= maximum * 2 && value.isWellFormed()
    && Buffer.byteLength(value, "utf8") <= maximum * 4
    && [...value].length <= maximum && value.trim() === value);
  const forbidden = multiline
    ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
    : /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;
  requireCondition(!forbidden.test(value));
  return value;
}

function documentCopy(policy, sourceVersion) {
  record(policy, ["title", "summary", "sections"]);
  const sectionIds = new Set();
  return {
    sourceVersion,
    title: text(policy.title, BUNDLE_LIMITS.titleCharacters),
    summary: text(policy.summary, BUNDLE_LIMITS.summaryCharacters),
    sections: list(policy.sections, BUNDLE_LIMITS.sectionsPerDocument).map((section) => {
      record(section, ["id", "title", "paragraphs"]);
      const id = text(section.id, BUNDLE_LIMITS.sectionIdCharacters);
      requireCondition(/^[a-z][a-z0-9-]*$/.test(id) && !sectionIds.has(id));
      sectionIds.add(id);
      return { id, title: text(section.title, BUNDLE_LIMITS.titleCharacters),
        paragraphs: list(section.paragraphs, BUNDLE_LIMITS.paragraphsPerSection)
          .map((paragraph) => text(paragraph, BUNDLE_LIMITS.paragraphCharacters, true)) };
    }),
  };
}

function ownerChecklist(documents) {
  const section = (slug, sectionId) => {
    requireCondition(documents.find((document) => document.slug === slug)
      ?.sections.some((value) => value.id === sectionId));
    return { path: REGISTRY_PATH, slug, sectionId };
  };
  const source = (path) => ({ path });
  const item = (id, question, references) => ({
    id, status: "OWNER_REVIEW_REQUIRED", question, references,
  });
  return [
    item("consent-and-suppression-schedule",
      "Decide separate consent-receipt and marketing-suppression retention/erasure schedules, including the minimum information needed to respect an opt-out. No period is settled by this bundle; the rent-evidence rule and unsubscribe capability TTL are not those schedules.",
      [section("privacy", "retention"), section("marketing", "change"), source(CONTINUATION_PATH)]),
    item("supplier-arrangements-and-transfers",
      "Review the actual supplier arrangements and identify any processing outside the UK and applicable safeguards. The draft names Google Cloud, Stripe and Resend; naming a supplier is not contract or transfer acceptance.",
      [section("privacy", "sharing"), source(DECISIONS_PATH)]),
    item("asset-rights-scope",
      "Review each partner/event asset's source, licence or permission scope and required attribution. Founder-confirmed permission is recorded, but per-asset receipts still need review; a public listing or image result is not reuse permission.",
      [section("content-standards", "rights"), section("privacy", "sharing"), source(DECISIONS_PATH)]),
    item("rent-evidence-runtime-alignment",
      "Check the agreed 12-calendar-month standard from the final verification decision against runtime scheduling, unresolved submissions, reviewed dispute/fraud/legal holds and account closure. Draft copy and local implementation do not prove hosted deletion behavior.",
      [section("privacy", "retention"), source(DECISIONS_PATH), source(CONTINUATION_PATH)]),
    item("individual-early-erasure",
      "Assess individual statutory erasure requests separately, including requests before ordinary rent-evidence expiry. The retention standard is not a blanket refusal of those rights, and a hold review is not an erasure decision.",
      [section("privacy", "choices"), section("privacy", "retention"), source(DECISIONS_PATH), source(CONTINUATION_PATH)]),
    item("exact-copy-and-consent-review",
      "Review the actual copy and the three proposed consent-purpose artifacts. Keep promotional email optional with a separate unticked choice and withdrawal route, distinct from essential messages. Independently seal accepted artifacts and reconcile published canonical pages before activation; these DRAFT hashes cannot do that.",
      [section("marketing", "choice"), section("marketing", "change"), section("privacy", "choices"), source(CONTINUATION_PATH)]),
  ];
}

/** Pure, bounded projection. Throws only a fixed safe code; never echoes input. */
export function buildPolicyOwnerReviewBundle(input) {
  try {
    record(input, ["version", "requiresReview", "policies"]);
    const sourceVersion = text(input.version, BUNDLE_LIMITS.versionCharacters);
    requireCondition(typeof input.requiresReview === "boolean");
    record(input.policies, SLUGS);
    let registryBytes = 0;
    const serialized = new Map();
    const documents = SLUGS.map((slug) => {
      const copy = documentCopy(input.policies[slug], sourceVersion);
      const artifactText = JSON.stringify(copy);
      const byteLength = Buffer.byteLength(artifactText, "utf8");
      requireCondition(byteLength <= BUNDLE_LIMITS.artifactUtf8Bytes);
      registryBytes += byteLength;
      requireCondition(registryBytes <= BUNDLE_LIMITS.registryUtf8Bytes);
      serialized.set(slug, artifactText);
      return { slug, draftHref: `/legal/${slug}`, status: "DRAFT", ...copy };
    });
    const artifactProposals = CONSENTS.map(({ purpose, slug, href }) => {
      const artifactText = serialized.get(slug);
      return { purpose, slug, href, sourceVersion, status: "DRAFT",
        serializationId: SERIALIZATION_ID, artifactText,
        utf8ByteLength: Buffer.byteLength(artifactText, "utf8"),
        hash: { status: "DRAFT", algorithm: "SHA-256",
          draftSha256: createHash("sha256").update(artifactText, "utf8").digest("hex"),
          notice: DRAFT_NOTICE } };
    });
    const bundle = {
      schemaVersion: 1, status: "DRAFT", reviewRequired: true, launchReady: false,
      source: { path: REGISTRY_PATH, version: sourceVersion, requiresReview: input.requiresReview },
      notice: DRAFT_NOTICE,
      serialization: { id: SERIALIZATION_ID, encoding: "UTF-8", bom: false,
        trailingNewline: false, format: "Compact JSON.stringify; no replacer or indentation",
        documentKeyOrder: ["sourceVersion", "title", "summary", "sections"],
        sectionKeyOrder: ["id", "title", "paragraphs"],
        preservation: "Exact strings and section/paragraph order; no Unicode normalization, trimming, HTML rendering or newline conversion" },
      limits: { ...BUNDLE_LIMITS }, documents, artifactProposals,
      ownerDecisionChecklist: ownerChecklist(documents),
      privacy: "Checked-in policy copy and fixed review questions only; no account, receipt, evidence, payment or runtime data is loaded.",
    };
    requireCondition(Buffer.byteLength(JSON.stringify(bundle), "utf8") + 1 <= BUNDLE_LIMITS.bundleUtf8Bytes);
    return bundle;
  } catch {
    throw new InvalidRegistry();
  }
}

function loadCurrentRegistry() {
  const registry = createRequire(import.meta.url)("../../src/lib/legal/rewards-policies.ts");
  return { version: registry.REWARDS_POLICY_VERSION,
    requiresReview: registry.REWARDS_POLICIES_REQUIRE_REVIEW, policies: registry.REWARDS_POLICIES };
}

/** No flags or environment inputs; optional loader seam is for memory-only tests. */
export function runCli(argv, loadRegistry = loadCurrentRegistry) {
  if (types.isProxy(argv) || !Array.isArray(argv) || argv.length !== 0
    || Reflect.ownKeys(argv).length !== 1 || Object.getPrototypeOf(argv) !== Array.prototype) {
    return { exitCode: 1, report: { status: "DRAFT", reviewRequired: true,
      launchReady: false, code: "CLI_ARGUMENTS_INVALID" } };
  }
  try {
    return { exitCode: 0, report: buildPolicyOwnerReviewBundle(loadRegistry()) };
  } catch {
    return { exitCode: 1, report: { status: "DRAFT", reviewRequired: true,
      launchReady: false, code: "POLICY_REGISTRY_UNAVAILABLE" } };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = runCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(result.report)}\n`);
  process.exitCode = result.exitCode;
}

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BUNDLE_LIMITS, buildPolicyOwnerReviewBundle, runCli } from "../policy-owner-review-bundle.mjs";

const registry = createRequire(import.meta.url)("../../../src/lib/legal/rewards-policies.ts");
const SCRIPT = fileURLToPath(new URL("../policy-owner-review-bundle.mjs", import.meta.url));
const SLUGS = ["accessibility", "company-information", "content-standards", "cookies",
  "marketing", "privacy", "refunds", "terms"];
const PURPOSES = ["terms_acceptance", "privacy_acknowledgement", "promotional_email"];
const HREFS = ["/terms", "/privacy", "/legal/marketing"];
const PRIVATE = "SYNTHETIC_NONPUBLIC_ACCOUNT_DATA_DO_NOT_ECHO";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fixture = () => ({ version: registry.REWARDS_POLICY_VERSION,
  requiresReview: registry.REWARDS_POLICIES_REQUIRE_REVIEW,
  policies: structuredClone(registry.REWARDS_POLICIES) });
const bundle = (input = fixture()) => buildPolicyOwnerReviewBundle(input);
const digests = (value) => value.artifactProposals.map((proposal) => proposal.hash.draftSha256);
function refused(input) {
  assert.throws(() => buildPolicyOwnerReviewBundle(input), (error) => {
    assert.equal(error.message, "POLICY_REGISTRY_INVALID");
    assert.ok(!String(error).includes(PRIVATE));
    return true;
  });
}
function freeze(value) {
  if (value !== null && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("all eight current registry documents are exact, versioned and DRAFT", () => {
  const value = bundle();
  assert.equal(registry.REWARDS_POLICIES_REQUIRE_REVIEW, true);
  assert.equal(value.source.requiresReview, true);
  assert.equal(value.reviewRequired, true);
  assert.equal(value.launchReady, false);
  assert.equal(value.status, "DRAFT");
  assert.deepEqual(Object.keys(registry.REWARDS_POLICIES).sort(), SLUGS);
  assert.deepEqual(value.documents.map((document) => document.slug), SLUGS);
  for (const document of value.documents) {
    const { slug, draftHref, status, sourceVersion, ...copy } = document;
    assert.equal(draftHref, `/legal/${slug}`);
    assert.equal(status, "DRAFT");
    assert.equal(sourceVersion, registry.REWARDS_POLICY_VERSION);
    assert.deepEqual(copy, registry.REWARDS_POLICIES[slug]);
  }
  assert.deepEqual(value.artifactProposals.map((proposal) => proposal.purpose), PURPOSES);
  assert.deepEqual(value.artifactProposals.map((proposal) => proposal.href), HREFS);
  assert.equal(registry.currentRewardsPolicyHref("terms"), "/terms");
  assert.equal(registry.currentRewardsPolicyHref("privacy"), "/privacy");
});

test("no approved-manifest fields or publication/approval claims are minted", () => {
  const value = bundle();
  assert.match(value.notice, /not an approved or published digest/);
  assert.match(value.notice, /legal certification/);
  assert.match(value.notice, /published-page parity/);
  assert.deepEqual(value.artifactProposals.map((proposal) => proposal.status), ["DRAFT", "DRAFT", "DRAFT"]);
  for (const proposal of value.artifactProposals) {
    assert.equal(proposal.hash.status, "DRAFT");
    assert.match(proposal.hash.draftSha256, /^[a-f0-9]{64}$/);
    assert.equal(proposal.hash.notice, value.notice);
  }
  const visit = (node) => {
    if (node === null || typeof node !== "object") return;
    for (const [key, item] of Object.entries(node)) {
      assert.ok(!["approved", "approvedBy", "approvedAt", "manifest", "sha256",
        "byteParity", "publishedParity", "certified", "documentSet"].includes(key), key);
      if (key === "status") assert.ok(["DRAFT", "OWNER_REVIEW_REQUIRED"].includes(item));
      visit(item);
    }
  };
  visit(value);
  // Even a future source gate value cannot upgrade a proposal's review state.
  const future = fixture(); future.requiresReview = false;
  const result = bundle(future);
  assert.equal(result.source.requiresReview, false);
  assert.equal(result.reviewRequired, true);
  assert.equal(result.launchReady, false);
  assert.equal(result.status, "DRAFT");
});

test("document serialization is reproducible using only its documented fields", () => {
  const value = bundle();
  assert.deepEqual(value.serialization.documentKeyOrder, ["sourceVersion", "title", "summary", "sections"]);
  assert.deepEqual(value.serialization.sectionKeyOrder, ["id", "title", "paragraphs"]);
  assert.equal(value.serialization.encoding, "UTF-8");
  assert.equal(value.serialization.bom, false);
  assert.equal(value.serialization.trailingNewline, false);
  for (const proposal of value.artifactProposals) {
    const policy = registry.REWARDS_POLICIES[proposal.slug];
    const exact = JSON.stringify({ sourceVersion: registry.REWARDS_POLICY_VERSION,
      title: policy.title, summary: policy.summary,
      sections: policy.sections.map(({ id, title, paragraphs }) => ({ id, title, paragraphs })) });
    assert.equal(proposal.artifactText, exact);
    assert.equal(proposal.serializationId, value.serialization.id);
    const bytes = Buffer.from(exact, "utf8");
    assert.equal(proposal.utf8ByteLength, bytes.length);
    assert.equal(proposal.hash.draftSha256, sha(bytes));
    for (const other of [Buffer.concat([bytes, Buffer.from("\n")]),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]),
      Buffer.from(JSON.stringify(JSON.parse(exact), null, 2))]) {
      assert.notEqual(proposal.hash.draftSha256, sha(other));
    }
  }
});

test("deterministic independent of input object key order and detached from input/output mutation", () => {
  const input = freeze(fixture());
  const before = JSON.stringify(input);
  const first = bundle(input);
  const reordered = { policies: Object.fromEntries(Object.entries(input.policies).reverse().map(([slug, policy]) =>
    [slug, { sections: policy.sections.map(({ id, title, paragraphs }) => ({ paragraphs, title, id })),
      summary: policy.summary, title: policy.title }])), requiresReview: input.requiresReview, version: input.version };
  assert.equal(JSON.stringify(first), JSON.stringify(bundle(reordered)));
  assert.equal(JSON.stringify(first), JSON.stringify(bundle(input)));
  first.documents[0].sections[0].paragraphs[0] = "Mutated output";
  first.serialization.documentKeyOrder.push("extra");
  assert.equal(JSON.stringify(input), before);
  assert.notEqual(JSON.stringify(first), JSON.stringify(bundle(input)));
});

for (const [field, edit] of [
  ["title", (policy) => { policy.title += " updated"; }],
  ["summary", (policy) => { policy.summary += " Updated."; }],
  ["section title", (policy) => { policy.sections[0].title += " updated"; }],
  ["section id", (policy) => { policy.sections[0].id += "-updated"; }],
  ["paragraph", (policy) => { policy.sections[0].paragraphs[0] += " Updated."; }],
  ["section order", (policy) => { policy.sections.reverse(); }],
  ["paragraph order", (policy) => { policy.sections[0].paragraphs.push("Second paragraph"); policy.sections[0].paragraphs.reverse(); }],
]) {
  test(`current terms ${field} drift changes the terms proposal only`, () => {
    const original = digests(bundle());
    const input = fixture(); edit(input.policies.terms);
    const changed = bundle(input);
    assert.notEqual(digests(changed)[0], original[0]);
    assert.deepEqual(digests(changed).slice(1), original.slice(1));
    assert.deepEqual(changed.documents.find((document) => document.slug === "terms").sections,
      input.policies.terms.sections);
  });
}

test("version drift affects all three proposals; nonconsent copy still travels verbatim", () => {
  const input = fixture(); input.version = "TEST-ONLY-next";
  const original = digests(bundle());
  const changed = bundle(input);
  digests(changed).forEach((hash, index) => assert.notEqual(hash, original[index]));
  changed.documents.forEach((document) => assert.equal(document.sourceVersion, input.version));
  const other = fixture(); other.policies.cookies.summary += " Updated.";
  assert.deepEqual(digests(bundle(other)), original);
  assert.equal(bundle(other).documents.find((document) => document.slug === "cookies").summary,
    other.policies.cookies.summary);
});

test("Unicode and internal whitespace are exact UTF-8 bytes, without normalization", () => {
  const input = fixture();
  const exact = "£ café e\u0301 😀 — ‘quoted’\r\nNext\tline\u2028separator";
  input.policies.marketing.sections[0].paragraphs = [exact];
  const proposal = bundle(input).artifactProposals[2];
  assert.equal(JSON.parse(proposal.artifactText).sections[0].paragraphs[0], exact);
  assert.equal(proposal.utf8ByteLength, Buffer.byteLength(proposal.artifactText, "utf8"));
  assert.ok(proposal.utf8ByteLength > proposal.artifactText.length);
  assert.equal(proposal.hash.draftSha256, sha(Buffer.from(proposal.artifactText, "utf8")));
  for (const normalized of [exact.normalize("NFC"), exact.replace("\r\n", "\n")]) {
    input.policies.marketing.sections[0].paragraphs = [normalized];
    assert.notEqual(bundle(input).artifactProposals[2].hash.draftSha256, proposal.hash.draftSha256);
  }
  input.policies.marketing.sections[0].paragraphs = ["a", "b"];
  const separate = digests(bundle(input))[2];
  input.policies.marketing.sections[0].paragraphs = ["a\n\nb"];
  assert.notEqual(digests(bundle(input))[2], separate);
});

test("owner questions cite real policy sections and existing open decisions, without invented periods", () => {
  const value = bundle();
  assert.deepEqual(value.ownerDecisionChecklist.map((item) => item.id), [
    "consent-and-suppression-schedule", "supplier-arrangements-and-transfers", "asset-rights-scope",
    "rent-evidence-runtime-alignment", "individual-early-erasure", "exact-copy-and-consent-review",
  ]);
  for (const item of value.ownerDecisionChecklist) {
    assert.equal(item.status, "OWNER_REVIEW_REQUIRED");
    assert.ok(item.references.length > 0);
    for (const reference of item.references) {
      if (reference.slug) assert.ok(registry.REWARDS_POLICIES[reference.slug].sections
        .some(({ id }) => id === reference.sectionId));
      else assert.ok(["docs/DECISIONS.md", "docs/compliance/policy-controls-continuation-2026-10-02.md"]
        .includes(reference.path));
    }
  }
  const [schedule, suppliers, rights, runtime, early] = value.ownerDecisionChecklist;
  assert.match(schedule.question, /No period is settled/);
  assert.match(schedule.question, /rent-evidence rule.*TTL are not those schedules/);
  assert.match(suppliers.question, /actual supplier arrangements/);
  assert.match(rights.question, /per-asset receipts still need review/);
  assert.match(runtime.question, /12-calendar-month.*final verification decision/);
  assert.match(early.question, /not a blanket refusal/);
  assert.match(early.question, /hold review is not an erasure decision/);
});

for (const [label, edit] of [
  ["missing doc", (v) => { delete v.policies.refunds; }],
  ["extra doc", (v) => { v.policies[PRIVATE] = v.policies.terms; }],
  ["null registry", () => null], ["array registry", () => []],
  ["nonobject registry", () => PRIVATE], ["undefined registry", () => undefined],
  ["extra account data", (v) => { v.account = PRIVATE; }],
  ["missing version", (v) => { delete v.version; }],
  ["empty version", (v) => { v.version = ""; }],
  ["oversize version", (v) => { v.version = "x".repeat(101); }],
  ["padded version", (v) => { v.version = " v1"; }],
  ["control version", (v) => { v.version = "v1\n"; }],
  ["numeric version", (v) => { v.version = 20261002; }],
  ["missing gate", (v) => { delete v.requiresReview; }],
  ["string gate", (v) => { v.requiresReview = "false"; }],
  ["null policies", (v) => { v.policies = null; }],
  ["array policies", (v) => { v.policies = Object.values(v.policies); }],
  ["null document", (v) => { v.policies.privacy = null; }],
  ["extra document data", (v) => { v.policies.privacy.email = PRIVATE; }],
  ["missing title", (v) => { delete v.policies.privacy.title; }],
  ["numeric title", (v) => { v.policies.privacy.title = 42; }],
  ["blank title", (v) => { v.policies.privacy.title = " "; }],
  ["oversize title", (v) => { v.policies.privacy.title = "x".repeat(121); }],
  ["oversize summary", (v) => { v.policies.privacy.summary = "x".repeat(1001); }],
  ["bidi title", (v) => { v.policies.privacy.title = "X\u202e"; }],
  ["null sections", (v) => { v.policies.privacy.sections = null; }],
  ["empty sections", (v) => { v.policies.privacy.sections = []; }],
  ["oversize sections", (v) => { v.policies.privacy.sections = Array(33).fill(v.policies.privacy.sections[0]); }],
  ["sparse sections", (v) => { delete v.policies.privacy.sections[0]; }],
  ["extra section-array data", (v) => { v.policies.privacy.sections.account = PRIVATE; }],
  ["null section", (v) => { v.policies.privacy.sections[0] = null; }],
  ["extra section data", (v) => { v.policies.privacy.sections[0].account = PRIVATE; }],
  ["missing section title", (v) => { delete v.policies.privacy.sections[0].title; }],
  ["duplicate section ids", (v) => { v.policies.privacy.sections[1].id = v.policies.privacy.sections[0].id; }],
  ["invalid section id", (v) => { v.policies.privacy.sections[0].id = "../private"; }],
  ["oversize section id", (v) => { v.policies.privacy.sections[0].id = "x".repeat(65); }],
  ["missing checklist section", (v) => { v.policies.privacy.sections = v.policies.privacy.sections.filter((s) => s.id !== "sharing"); }],
  ["null paragraphs", (v) => { v.policies.privacy.sections[0].paragraphs = null; }],
  ["empty paragraphs", (v) => { v.policies.privacy.sections[0].paragraphs = []; }],
  ["oversize paragraphs", (v) => { v.policies.privacy.sections[0].paragraphs = Array(33).fill("x"); }],
  ["sparse paragraphs", (v) => { v.policies.privacy.sections[0].paragraphs = Array(1); }],
  ["empty paragraph", (v) => { v.policies.privacy.sections[0].paragraphs = [""]; }],
  ["object paragraph", (v) => { v.policies.privacy.sections[0].paragraphs = [{ account: PRIVATE }]; }],
  ["oversize paragraph", (v) => { v.policies.privacy.sections[0].paragraphs = ["x".repeat(8193)]; }],
  ["control paragraph", (v) => { v.policies.privacy.sections[0].paragraphs = ["a\0b"]; }],
  ["lone high surrogate", (v) => { v.policies.privacy.sections[0].paragraphs = ["a\ud800b"]; }],
  ["lone low surrogate", (v) => { v.policies.privacy.summary = "a\udc00b"; }],
  ["cyclic input", (v) => { v.policies.privacy.sections[0].paragraphs = [v]; }],
  ["symbol field", (v) => { v[Symbol(PRIVATE)] = PRIVATE; }],
  ["hidden field", (v) => { Object.defineProperty(v.policies.terms, "account", { value: PRIVATE }); }],
  ["hidden expected field", (v) => { Object.defineProperty(v, "version", { enumerable: false }); }],
  ["inherited account data", (v) => { Object.setPrototypeOf(v, { account: PRIVATE }); }],
  ["class instance", (v) => Object.assign(new (class {})(), v)],
  ["replaced array prototype", (v) => { Object.setPrototypeOf(v.policies.privacy.sections, {}); }],
]) {
  test(`strict safe refusal: ${label}`, () => {
    const input = fixture();
    const result = edit(input);
    refused(label === "undefined registry" ? undefined : result === undefined ? input : result);
  });
}

test("accessors, toJSON and proxies are refused without executing untrusted code", () => {
  for (const target of ["root", "policy", "section", "paragraphs"]) {
    const input = fixture(); let calls = 0;
    const getter = { enumerable: true, get() { calls++; throw new Error(PRIVATE); } };
    if (target === "root") Object.defineProperty(input, "version", getter);
    if (target === "policy") Object.defineProperty(input.policies.terms, "title", getter);
    if (target === "section") Object.defineProperty(input.policies.terms.sections[0], "title", getter);
    if (target === "paragraphs") Object.defineProperty(input.policies.terms.sections[0].paragraphs, "0", getter);
    refused(input); assert.equal(calls, 0);
  }
  const custom = fixture(); let calls = 0;
  custom.policies.terms.toJSON = () => { calls++; throw new Error(PRIVATE); };
  refused(custom); assert.equal(calls, 0);
  const proxy = new Proxy(fixture(), { getPrototypeOf() { calls++; throw new Error(PRIVATE); } });
  refused(proxy); assert.equal(calls, 0);
  const revoked = Proxy.revocable(fixture(), {}); revoked.revoke(); refused(revoked.proxy);
});

test("Unicode character and serialized UTF-8 byte limits are enforced", () => {
  const input = fixture(); input.policies.terms.title = "😀".repeat(120);
  assert.equal(bundle(input).documents.find((document) => document.slug === "terms").title, input.policies.terms.title);
  input.policies.terms.title += "😀"; refused(input);
  for (const paragraph of ["x".repeat(8192), "😀".repeat(8192)]) {
    const bounded = fixture(); bounded.policies.terms.sections[0].paragraphs = [paragraph];
    assert.equal(JSON.parse(bundle(bounded).artifactProposals[0].artifactText).sections[0].paragraphs[0], paragraph);
  }
  const bytes = fixture(); bytes.policies.terms.sections[0].paragraphs = Array(3).fill("😀".repeat(8192));
  refused(bytes); // Under field/count limits but over the 64 KiB artifact bound.
  const value = bundle();
  assert.ok(Buffer.byteLength(JSON.stringify(value)) + 1 <= BUNDLE_LIMITS.bundleUtf8Bytes);
  assert.ok(value.artifactProposals.every((proposal) => proposal.utf8ByteLength <= BUNDLE_LIMITS.artifactUtf8Bytes));
});

test("CLI rejects all arguments before loading a registry and never echoes private input", () => {
  const revoked = Proxy.revocable([], {}); revoked.revoke();
  for (const argv of [["--output", PRIVATE], ["--approve"], [PRIVATE], ["--help"], null, {}, "",
    Object.assign([], { account: PRIVATE }), new Proxy([], {}), revoked.proxy]) {
    let calls = 0;
    const result = runCli(argv, () => { calls++; throw new Error(PRIVATE); });
    assert.equal(calls, 0);
    assert.deepEqual(result, { exitCode: 1, report: { status: "DRAFT", reviewRequired: true,
      launchReady: false, code: "CLI_ARGUMENTS_INVALID" } });
    assert.ok(!JSON.stringify(result).includes(PRIVATE));
  }
});

test("CLI errors are fixed codes, not loader messages, paths or malformed input", () => {
  for (const loader of [() => { throw new Error(PRIVATE); }, () => ({ account: PRIVATE }),
    () => { throw { code: PRIVATE, message: PRIVATE }; }, null]) {
    assert.deepEqual(runCli([], loader), { exitCode: 1, report: { status: "DRAFT",
      reviewRequired: true, launchReady: false, code: "POLICY_REGISTRY_UNAVAILABLE" } });
  }
});

test("real Node 22 CLI emits only deterministic JSON, independent of cwd and environment", () => {
  const first = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", timeout: 10_000 });
  const second = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", timeout: 10_000,
    cwd: "/private/tmp", env: { ...process.env, REWARDS_POLICY_VERSION: PRIVATE,
      REWARDS_POLICIES_REQUIRE_REVIEW: "false", REWARDS_MARKETING_ENABLED: "true",
      REWARDS_MEMBER_CONSENT_DOCUMENTS: PRIVATE } });
  for (const result of [first, second]) {
    assert.equal(result.error, undefined); assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, `${JSON.stringify(bundle())}\n`);
    assert.ok(!result.stdout.includes(PRIVATE));
  }
  assert.equal(first.stdout, second.stdout);
  const invalid = spawnSync(process.execPath, [SCRIPT, "--approve", PRIVATE],
    { encoding: "utf8", timeout: 10_000 });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stderr, "");
  assert.deepEqual(JSON.parse(invalid.stdout), { status: "DRAFT", reviewRequired: true,
    launchReady: false, code: "CLI_ARGUMENTS_INVALID" });
});

test("implementation imports only Node builtins and the fixed public registry, no runtime I/O/configuration", () => {
  const source = readFileSync(SCRIPT, "utf8");
  const imports = [...source.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(imports, ["node:crypto", "node:module", "node:path", "node:url", "node:util"]);
  assert.ok(source.includes('("../../src/lib/legal/rewards-policies.ts")'));
  assert.doesNotMatch(source, /process\.env|fetch\(|writeFile|mkdir|node:(?:fs|http|https|net|child_process)/);
});

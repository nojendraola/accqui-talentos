import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BUNDLE_LIMITS, buildPolicyOwnerReviewBundle } from "../policy-owner-review-bundle.mjs";
import { renderPolicyOwnerReviewHtml, runCli } from "../policy-owner-review-html.mjs";

const registry = createRequire(import.meta.url)("../../../src/lib/legal/rewards-policies.ts");
const SCRIPT = fileURLToPath(new URL("../policy-owner-review-html.mjs", import.meta.url));
const SLUGS = ["accessibility", "company-information", "content-standards", "cookies",
  "marketing", "privacy", "refunds", "terms"];
const PRIVATE = "SYNTHETIC_PRIVATE_DATA_NEVER_ECHO";
const fixture = () => ({ version: registry.REWARDS_POLICY_VERSION,
  requiresReview: registry.REWARDS_POLICIES_REQUIRE_REVIEW,
  policies: structuredClone(registry.REWARDS_POLICIES) });
const bundle = (input = fixture()) => buildPolicyOwnerReviewBundle(input);
// Test decoding only: compare the actual rendered text with its authoritative
// input, rather than calculating expected HTML with the renderer's own helper.
const decode = (value) => value.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => ({
  amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'",
})[entity]);
const tagText = (html, tag) => [...html.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))]
  .map((match) => decode(match[1]));
function refused(input) {
  assert.throws(() => renderPolicyOwnerReviewHtml(input), (error) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, "POLICY_REVIEW_BUNDLE_INVALID");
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

test("eight exact registry drafts preserve every title, summary, section and paragraph in order", () => {
  const value = bundle();
  const html = renderPolicyOwnerReviewHtml(value);
  const articles = [...html.matchAll(/<article class="document" id="policy-([a-z-]+)"[^>]*>([\s\S]*?)<\/article>/g)];
  assert.deepEqual(articles.map((match) => match[1]), SLUGS);
  assert.equal(articles.length, 8);
  articles.forEach((match, index) => {
    const document = value.documents[index];
    assert.deepEqual(tagText(match[2], "h2"), [document.title]);
    assert.deepEqual(tagText(match[2], "h3"), document.sections.map((section) => section.title));
    const summary = match[2].match(/<p class="summary lead">([\s\S]*?)<\/p>/)[1];
    assert.equal(decode(summary), document.summary);
    const sections = [...match[2].matchAll(/<section class="policy-section"[^>]*>([\s\S]*?)<\/section>/g)];
    assert.equal(sections.length, document.sections.length);
    sections.forEach((section, sectionIndex) => {
      assert.deepEqual(tagText(section[1], "p"), document.sections[sectionIndex].paragraphs);
    });
  });
  assert.match(html, /^<!doctype html>\n<html lang="en">/);
  assert.match(html, /<meta charset="utf-8">/);
  assert.ok(html.endsWith("</html>\n"));
});

test("official SVG is copied verbatim; the standalone page has no resource dependency", () => {
  const html = renderPolicyOwnerReviewHtml(bundle());
  const official = readFileSync(new URL("../../../public/accqui-logo.svg", import.meta.url), "utf8").trim();
  assert.equal(html.match(/<svg[\s\S]*?<\/svg>/)[0], official);
  assert.match(html, /role="img" aria-label="Accqui"/);
  assert.match(html, /--ink:#0f111e;--paper:#f8f6f0;--cream:#fbf8ef;--green:#2d4a2b/);
  assert.doesNotMatch(html, /<(?:script|iframe|object|embed|img|link|audio|video|form|input|button)\b/i);
  assert.doesNotMatch(html, /\b(?:src|srcset|action|on\w+)\s*=|@import|url\(|@font-face/i);
  assert.match(html, /default-src 'none'; script-src 'none'/);
  assert.match(html, /connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'/);
});

test("all navigation is local, unique, focusable and covers every policy and section", () => {
  const value = bundle();
  const html = renderPolicyOwnerReviewHtml(value);
  const ids = [...html.matchAll(/\bid="([^"]*)"/g)].map((match) => decode(match[1]));
  assert.equal(ids.length, new Set(ids).size);
  const links = [...html.matchAll(/href="([^"]*)"/g)].map((match) => decode(match[1]));
  links.forEach((href) => {
    assert.ok(href.startsWith("#"), href);
    assert.ok(ids.includes(href.slice(1)), href);
  });
  value.documents.forEach((document) => {
    const id = `policy-${document.slug}`;
    assert.ok(links.includes(`#${id}`));
    assert.ok(html.includes(`id="${id}" aria-labelledby="${id}-title" tabindex="-1"`));
    document.sections.forEach((section) => {
      const sectionId = `${id}-section-${section.id}`;
      assert.ok(links.includes(`#${sectionId}`));
      assert.ok(html.includes(`id="${sectionId}" aria-labelledby="${sectionId}-title" tabindex="-1"`));
    });
  });
  assert.match(html, /class="skip" href="#main">Skip to policy review/);
  assert.match(html, /<main id="main" tabindex="-1">/);
  assert.match(html, /:focus-visible/);
  assert.match(html, /prefers-reduced-motion:reduce/);
  assert.doesNotMatch(html, /@keyframes|display:none[^}]*policy|<details|<[^>]*\s(?:hidden|aria-hidden)=/i);
  assert.match(html, /Ctrl\+F/);
  assert.match(html, /⌘F/);
  assert.match(html, /Find in page/);
});

test("review state and all existing questions/artifacts stay DRAFT even if the source gate changes", () => {
  for (const requiresReview of [true, false]) {
    const input = fixture(); input.requiresReview = requiresReview;
    const value = bundle(input);
    const html = renderPolicyOwnerReviewHtml(value);
    assert.equal((html.match(/class="badge draft">DRAFT<\/span>/g) ?? []).length, 9);
    assert.match(html, /DRAFT · Review required · Not launched/);
    assert.match(html, /always requires review/);
    assert.ok(html.includes(`Source requires review: <code>${requiresReview}</code>`));
    const questions = html.match(/<ol class="checklist">([\s\S]*?)<\/ol>/)[1];
    assert.deepEqual(tagText(questions, "h3"), value.ownerDecisionChecklist.map((item) => item.id));
    assert.deepEqual(tagText(questions, "p"), value.ownerDecisionChecklist.map((item) => item.question));
    assert.equal((questions.match(/OWNER_REVIEW_REQUIRED/g) ?? []).length, 6);
    value.artifactProposals.forEach((proposal) => {
      assert.ok(html.includes(proposal.hash.draftSha256));
      assert.ok(html.includes(`<dd>${proposal.utf8ByteLength}</dd>`));
    });
    const artifacts = [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].map((match) => decode(match[1]));
    assert.deepEqual(artifacts, value.artifactProposals.map((proposal) => proposal.artifactText));
    assert.match(html, /not this HTML or current published pages/);
    assert.doesNotMatch(html, /<(?:button|form|input)\b/);
  }
});

test("hostile policy text is escaped in headings, paragraphs, serialized copy and attribute labels", () => {
  const input = fixture();
  const attack = '</style><script>alert("x")</script><img src="https://invalid.example/x" onerror="x"> & \'quoted\'';
  const label = '\" onmouseover=\"x\" <tag> & \'title\'';
  input.version = label;
  input.policies.marketing.title = label;
  input.policies.marketing.summary = attack;
  input.policies.marketing.sections[0].title = label;
  input.policies.marketing.sections[0].paragraphs = [attack, "&#60;script&#62; **markdown** [go](javascript:alert(1))"];
  const value = bundle(input);
  const html = renderPolicyOwnerReviewHtml(value);
  assert.doesNotMatch(html, /<script|<img|<tag>|\bon(?:mouseover|error)="x"/i);
  assert.ok(html.includes('&lt;/style&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));
  assert.ok(html.includes('aria-label="&quot; onmouseover=&quot;x&quot; &lt;tag&gt; &amp; &#39;title&#39; sections"'));
  assert.ok(html.includes('&amp;#60;script&amp;#62; **markdown** [go](javascript:alert(1))'));
  const article = html.match(/<article class="document" id="policy-marketing"[^>]*>([\s\S]*?)<\/article>/)[1];
  assert.deepEqual(tagText(article, "h2"), [label]);
  const paragraphs = article.match(/<section class="policy-section"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.deepEqual(tagText(paragraphs, "p"), input.policies.marketing.sections[0].paragraphs);
  const artifact = [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)][2][1];
  assert.equal(decode(artifact), value.artifactProposals[2].artifactText);
  assert.ok([...html.matchAll(/href="([^"]+)"/g)].every((match) => match[1].startsWith("#")));
});

test("Unicode, CRLF, tabs and combining characters remain exact and do not mutate the bundle", () => {
  const input = fixture();
  const exact = "£ café e\u0301 😀 — ‘quoted’\r\nNext\tline\u2028separator";
  input.policies.marketing.sections[0].paragraphs = [exact];
  const value = freeze(bundle(input));
  const before = JSON.stringify(value);
  const first = renderPolicyOwnerReviewHtml(value);
  assert.equal(first, renderPolicyOwnerReviewHtml(value));
  assert.equal(first, renderPolicyOwnerReviewHtml(JSON.parse(before)));
  assert.equal(JSON.stringify(value), before);
  assert.ok(tagText(first, "p").includes(exact));
  assert.match(first, /white-space:pre-wrap/);
});

for (const [label, edit] of [
  ["null", () => null], ["undefined", () => undefined], ["string", () => PRIVATE], ["array", () => []],
  ["root extra", (v) => { v.account = PRIVATE; }],
  ["root missing", (v) => { delete v.privacy; }],
  ["schema version", (v) => { v.schemaVersion = 2; }],
  ["root status", (v) => { v.status = "APPROVED"; }],
  ["review cleared", (v) => { v.reviewRequired = false; }],
  ["launch enabled", (v) => { v.launchReady = true; }],
  ["source path", (v) => { v.source.path = `https://invalid.example/${PRIVATE}`; }],
  ["source flag", (v) => { v.source.requiresReview = "false"; }],
  ["source extra", (v) => { v.source.toJSON = () => PRIVATE; }],
  ["notice drift", (v) => { v.notice = PRIVATE; }],
  ["serialization drift", (v) => { v.serialization.bom = true; }],
  ["limits widened", (v) => { v.limits.bundleUtf8Bytes++; }],
  ["missing draft", (v) => { v.documents.pop(); }],
  ["ninth draft", (v) => { v.documents.push(v.documents[0]); }],
  ["duplicate slug", (v) => { v.documents[1].slug = v.documents[0].slug; }],
  ["document order", (v) => { v.documents.reverse(); }],
  ["document null", (v) => { v.documents[0] = null; }],
  ["document extra", (v) => { v.documents[0].account = PRIVATE; }],
  ["document status", (v) => { v.documents[0].status = "LIVE"; }],
  ["document version", (v) => { v.documents[0].sourceVersion = PRIVATE; }],
  ["route injection", (v) => { v.documents[0].draftHref = 'javascript:"onfocus="x'; }],
  ["section null", (v) => { v.documents[0].sections[0] = null; }],
  ["section extra", (v) => { v.documents[0].sections[0].account = PRIVATE; }],
  ["duplicate section id", (v) => { v.documents[0].sections[1].id = v.documents[0].sections[0].id; }],
  ["attribute section id", (v) => { v.documents[0].sections[0].id = 'x" onfocus="x'; }],
  ["missing checklist section", (v) => { v.documents[5].sections = v.documents[5].sections.filter((s) => s.id !== "retention"); }],
  ["paragraph object", (v) => { v.documents[0].sections[0].paragraphs[0] = { account: PRIVATE }; }],
  ["lone surrogate", (v) => { v.documents[0].title = "x\ud800"; }],
  ["bidi", (v) => { v.documents[0].title = "x\u202e"; }],
  ["control", (v) => { v.documents[0].summary = "x\0y"; }],
  ["paragraph padding", (v) => { v.documents[0].sections[0].paragraphs[0] = " x "; }],
  ["empty title", (v) => { v.documents[0].title = ""; }],
  ["proposal missing", (v) => { v.artifactProposals.pop(); }],
  ["proposal extra", (v) => { v.artifactProposals[0].approved = true; }],
  ["artifact bytes drift", (v) => { v.artifactProposals[0].artifactText += "\n"; }],
  ["artifact count drift", (v) => { v.artifactProposals[0].utf8ByteLength++; }],
  ["hash drift", (v) => { v.artifactProposals[0].hash.draftSha256 = "0".repeat(64); }],
  ["hash status", (v) => { v.artifactProposals[0].hash.status = "APPROVED"; }],
  ["question drift", (v) => { v.ownerDecisionChecklist[0].question = PRIVATE; }],
  ["question status", (v) => { v.ownerDecisionChecklist[0].status = "DONE"; }],
  ["reference drift", (v) => { v.ownerDecisionChecklist[0].references[0].sectionId = PRIVATE; }],
  ["reference extra", (v) => { v.ownerDecisionChecklist[0].references[0].account = PRIVATE; }],
  ["privacy drift", (v) => { v.privacy = PRIVATE; }],
  ["cycle", (v) => { v.documents[0].sections[0].paragraphs[0] = v; }],
  ["symbol field", (v) => { v[Symbol(PRIVATE)] = PRIVATE; }],
  ["hidden field", (v) => { Object.defineProperty(v, "account", { value: PRIVATE }); }],
  ["hidden expected field", (v) => { Object.defineProperty(v, "status", { enumerable: false }); }],
  ["inherited field", (v) => { Object.setPrototypeOf(v, { account: PRIVATE }); }],
  ["class", (v) => Object.assign(new (class {})(), v)],
  ["array prototype", (v) => { Object.setPrototypeOf(v.documents, {}); }],
  ["sparse documents", (v) => { delete v.documents[0]; }],
  ["sparse paragraphs", (v) => { v.documents[0].sections[0].paragraphs = Array(1); }],
  ["array extra", (v) => { v.documents.account = PRIVATE; }],
]) {
  test(`fixed safe refusal: ${label}`, () => {
    const value = bundle();
    const result = edit(value);
    refused(label === "undefined" ? undefined : result === undefined ? value : result);
  });
}

test("getters, toJSON, coercion and Proxy traps never execute anywhere in the bundle", () => {
  for (const select of [
    (v) => [v, "documents"], (v) => [v.source, "version"],
    (v) => [v.documents, "0"], (v) => [v.documents[0], "title"],
    (v) => [v.documents[0].sections[0], "title"],
    (v) => [v.documents[0].sections[0].paragraphs, "0"],
    (v) => [v.artifactProposals[0], "artifactText"],
    (v) => [v.artifactProposals[0].hash, "draftSha256"],
    (v) => [v.ownerDecisionChecklist[0], "question"],
    (v) => [v.ownerDecisionChecklist[0].references[0], "path"],
  ]) {
    const value = bundle(); let calls = 0;
    const [target, key] = select(value);
    Object.defineProperty(target, key, { enumerable: true, get() { calls++; throw new Error(PRIVATE); } });
    refused(value); assert.equal(calls, 0);
  }
  const value = bundle(); let calls = 0;
  value.documents[0].toJSON = () => { calls++; throw new Error(PRIVATE); };
  refused(value); assert.equal(calls, 0);
  const coercion = bundle();
  coercion.documents[0].title = { toString() { calls++; throw new Error(PRIVATE); } };
  refused(coercion); assert.equal(calls, 0);
  for (const wrap of [(v, proxy) => proxy(v), (v, proxy) => { v.documents = proxy(v.documents); return v; },
    (v, proxy) => { v.artifactProposals[0].hash = proxy(v.artifactProposals[0].hash); return v; }]) {
    const proxy = (target) => new Proxy(target, { getPrototypeOf() { calls++; throw new Error(PRIVATE); },
      get() { calls++; throw new Error(PRIVATE); }, ownKeys() { calls++; throw new Error(PRIVATE); } });
    refused(wrap(bundle(), proxy)); assert.equal(calls, 0);
  }
  const revoked = Proxy.revocable(bundle(), {}); revoked.revoke(); refused(revoked.proxy);
});

for (const [label, edit] of [
  ["version", (v) => { v.source.version = "x".repeat(101); }],
  ["title", (v) => { v.documents[0].title = "x".repeat(121); }],
  ["summary", (v) => { v.documents[0].summary = "x".repeat(1001); }],
  ["id", (v) => { v.documents[0].sections[0].id = "x".repeat(65); }],
  ["paragraph", (v) => { v.documents[0].sections[0].paragraphs[0] = "x".repeat(8193); }],
  ["sections", (v) => { v.documents[0].sections = Array(33).fill(v.documents[0].sections[0]); }],
  ["paragraphs", (v) => { v.documents[0].sections[0].paragraphs = Array(33).fill("x"); }],
  ["huge sparse array", (v) => { v.documents = Array(2 ** 32 - 1); }],
  ["64 KiB artifact", (v) => { v.documents[0].sections[0].paragraphs = Array(3).fill("😀".repeat(8192)); }],
  ["1 MiB metadata", (v) => { v.notice = "x".repeat(1_048_577); }],
  ["1 MiB artifact text", (v) => { v.artifactProposals[0].artifactText = "x".repeat(1_048_577); }],
]) {
  test(`runtime bound: ${label}`, () => { const value = bundle(); edit(value); refused(value); });
}

test("maximum field/count sizes and a large valid bundle render with escaping expansion", () => {
  const input = fixture();
  input.version = "v".repeat(100);
  for (const policy of Object.values(input.policies)) {
    policy.title = "😀".repeat(120);
    policy.summary = "s".repeat(1000);
    policy.sections[0].paragraphs = Array(32).fill("<&>\"'");
    const used = new Set(policy.sections.map((s) => s.id));
    while (policy.sections.length < 32) {
      const id = `extra-${policy.sections.length}`;
      assert.ok(!used.has(id)); used.add(id);
      policy.sections.push({ id, title: "Section", paragraphs: ["x"] });
    }
  }
  // Byte counts stay under the artifact/registry/bundle caps while each of
  // eight documents carries a full-size Unicode paragraph.
  for (const policy of Object.values(input.policies)) {
    policy.sections[1].paragraphs = ["😀".repeat(8192)];
  }
  const value = bundle(input);
  assert.equal(BUNDLE_LIMITS.bundleUtf8Bytes, 1_048_576);
  assert.ok(Buffer.byteLength(JSON.stringify(value), "utf8") + 1 <= 1_048_576);
  assert.ok(renderPolicyOwnerReviewHtml(value).includes("&lt;&amp;&gt;&quot;&#39;"));
});

test("CLI rejects arguments before loading and fixes all failure text without echoing input", () => {
  const revoked = Proxy.revocable([], {}); revoked.revoke();
  for (const argv of [["--approve", PRIVATE], ["--output", PRIVATE], ["--help"], null, {}, PRIVATE,
    Object.assign([], { account: PRIVATE }), new Proxy([], {}), revoked.proxy]) {
    let calls = 0;
    const result = runCli(argv, () => { calls++; throw new Error(PRIVATE); });
    assert.equal(calls, 0); assert.equal(result.exitCode, 1);
    assert.ok(result.html.includes("CLI_ARGUMENTS_INVALID"));
    assert.ok(!result.html.includes(PRIVATE));
    assert.match(result.html, /Review required · Not launched/);
  }
  for (const loader of [null, () => { throw new Error(PRIVATE); }, () => ({ account: PRIVATE }),
    () => { throw { code: PRIVATE }; }]) {
    const result = runCli([], loader);
    assert.equal(result.exitCode, 1);
    assert.ok(result.html.includes("POLICY_REVIEW_BUNDLE_UNAVAILABLE"));
    assert.ok(!result.html.includes(PRIVATE));
  }
  assert.deepEqual(runCli([], () => bundle()), { exitCode: 0, html: renderPolicyOwnerReviewHtml(bundle()) });
});

test("actual Node 22 CLI writes deterministic HTML only to stdout, independent of cwd/configuration", () => {
  assert.equal(Number(process.versions.node.split(".")[0]), 22, "Run this focused suite with native Node 22");
  const first = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", timeout: 10_000, maxBuffer: 2_097_152 });
  const second = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", timeout: 10_000,
    maxBuffer: 2_097_152, cwd: "/private/tmp", env: { ...process.env,
      REWARDS_POLICIES_REQUIRE_REVIEW: "false", REWARDS_MARKETING_ENABLED: "true",
      POLICY_HTML_OUTPUT: PRIVATE, REWARDS_POLICY_VERSION: PRIVATE } });
  for (const result of [first, second]) {
    assert.equal(result.error, undefined); assert.equal(result.status, 0);
    assert.equal(result.stderr, ""); assert.equal(result.stdout, renderPolicyOwnerReviewHtml(bundle()));
    assert.ok(!result.stdout.includes(PRIVATE));
  }
  const invalid = spawnSync(process.execPath, [SCRIPT, "--output", PRIVATE], { encoding: "utf8", timeout: 10_000 });
  assert.equal(invalid.error, undefined); assert.equal(invalid.status, 1); assert.equal(invalid.stderr, "");
  assert.equal(invalid.stdout, runCli(["--output", PRIVATE]).html);
});

test("renderer source has only builtins/bundle imports and no I/O, eval, third-party embeds or state mutation", () => {
  const source = readFileSync(SCRIPT, "utf8");
  assert.deepEqual([...source.matchAll(/from "([^"]+)"/g)].map((match) => match[1]),
    ["node:path", "node:url", "node:util", "./policy-owner-review-bundle.mjs"]);
  assert.doesNotMatch(source, /process\.env|fetch\(|writeFile|mkdir|eval\(|new Function|localStorage|sessionStorage|document\.cookie|node:(?:fs|http|https|net|child_process)/);
  assert.doesNotMatch(source, /<script\b|<iframe\b|@import|@font-face|url\(/);
});

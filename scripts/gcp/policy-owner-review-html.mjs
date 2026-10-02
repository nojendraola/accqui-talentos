#!/usr/bin/env node

/** Offline, read-only HTML for policy-owner-review-bundle.mjs; Node 22.
 * node scripts/gcp/policy-owner-review-html.mjs emits HTML to stdout only.
 * No flags, configuration, disk writes or network. Browser Find searches the
 * fully visible copy (Cmd/Ctrl+F); no script, persistence or remote resources.
 * renderPolicyOwnerReviewHtml(bundle) is pure. It accepts only the builder's
 * bounded v1 shape, checks proposal byte/hash parity, and never upgrades DRAFT.
 * HTML is a reading aid, NOT artifact bytes, an approval or release evidence.
 */

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { types } from "node:util";
import { BUNDLE_LIMITS, buildPolicyOwnerReviewBundle, runCli as bundleCli } from "./policy-owner-review-bundle.mjs";

const SLUGS = Object.freeze([
  "accessibility", "company-information", "content-standards", "cookies",
  "marketing", "privacy", "refunds", "terms",
]);
const ROOT_FIELDS = ["schemaVersion", "status", "reviewRequired", "launchReady", "source",
  "notice", "serialization", "limits", "documents", "artifactProposals", "ownerDecisionChecklist", "privacy"];
const ERROR_CODE = "POLICY_REVIEW_BUNDLE_INVALID";
class InvalidBundle extends Error {
  constructor() { super(ERROR_CODE); }
}
function requireCondition(condition) {
  if (!condition) throw new InvalidBundle();
}

// Inspect descriptors before reading values. Never execute getters, toJSON,
// coercion hooks or Proxy traps supplied by the caller, including revoked ones.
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
}
function list(value, maximum) {
  requireCondition(!types.isProxy(value) && Array.isArray(value)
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
}
function boundedText(value, maximum) {
  // The existing builder subsequently checks code points, controls and padding.
  requireCondition(typeof value === "string" && value.length > 0
    && value.length <= maximum * 2 && value.isWellFormed()
    && Buffer.byteLength(value, "utf8") <= maximum * 4);
  return value;
}
function sameShape(value, expected) {
  if (expected === null || typeof expected !== "object") {
    requireCondition(value === expected);
    return;
  }
  if (Array.isArray(expected)) {
    list(value, expected.length);
    requireCondition(value.length === expected.length);
    expected.forEach((item, index) => sameShape(value[index], item));
  } else {
    const fields = Object.keys(expected);
    record(value, fields);
    fields.forEach((key) => sameShape(value[key], expected[key]));
  }
}
function validatedBundle(input) {
  record(input, ROOT_FIELDS);
  record(input.source, ["path", "version", "requiresReview"]);
  const version = boundedText(input.source.version, BUNDLE_LIMITS.versionCharacters);
  requireCondition(typeof input.source.requiresReview === "boolean");
  list(input.documents, BUNDLE_LIMITS.documents);
  requireCondition(input.documents.length === SLUGS.length);
  let copyBytes = 0;
  const policies = {};
  input.documents.forEach((document, index) => {
    record(document, ["slug", "draftHref", "status", "sourceVersion", "title", "summary", "sections"]);
    requireCondition(document.slug === SLUGS[index]);
    list(document.sections, BUNDLE_LIMITS.sectionsPerDocument);
    let rawDocumentBytes = 0;
    const copyText = (value, maximum) => {
      const safe = boundedText(value, maximum);
      rawDocumentBytes += Buffer.byteLength(safe, "utf8");
      // Refuse excess copy before building/serializing a large nested document.
      requireCondition(rawDocumentBytes <= BUNDLE_LIMITS.artifactUtf8Bytes);
      return safe;
    };
    const policy = {
      title: copyText(document.title, BUNDLE_LIMITS.titleCharacters),
      summary: copyText(document.summary, BUNDLE_LIMITS.summaryCharacters),
      sections: document.sections.map((section) => {
        record(section, ["id", "title", "paragraphs"]);
        list(section.paragraphs, BUNDLE_LIMITS.paragraphsPerSection);
        return {
          id: copyText(section.id, BUNDLE_LIMITS.sectionIdCharacters),
          title: copyText(section.title, BUNDLE_LIMITS.titleCharacters),
          paragraphs: section.paragraphs.map((paragraph) => copyText(paragraph, BUNDLE_LIMITS.paragraphCharacters)),
        };
      }),
    };
    const artifactBytes = Buffer.byteLength(JSON.stringify({ sourceVersion: version, ...policy }), "utf8");
    requireCondition(artifactBytes <= BUNDLE_LIMITS.artifactUtf8Bytes);
    copyBytes += artifactBytes;
    requireCondition(copyBytes <= BUNDLE_LIMITS.registryUtf8Bytes);
    policies[SLUGS[index]] = policy;
  });
  // Reuse the authoritative serialization, hashes, bounds and fixed questions.
  // Compare all supplied metadata before rendering this detached safe copy.
  const expected = buildPolicyOwnerReviewBundle({ version, requiresReview: input.source.requiresReview, policies });
  sameShape(input, expected);
  return expected;
}
function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}
const documentId = (slug) => `policy-${slug}`;
const sectionId = (slug, id) => `${documentId(slug)}-section-${id}`;
function link(id, label) {
  return `<a href="#${escapeHtml(id)}">${escapeHtml(label)}</a>`;
}

// Exact static public/accqui-logo.svg, checked byte-for-byte by the focused test.
// No policy-supplied SVG, image source, CSS or resource URL is ever interpolated.
const BRAND = `<svg width="490" height="154" viewBox="0 0 490 154" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path d="M67.6074 0L28.7729 71.2833H49.9553L64.7831 44.2874L108.56 123.864H136.627L67.6074 0Z" fill="#0F111E"/>
  <path d="M0 123.864L21.006 84.8695H79.0813L70.4317 101.279H47.8371L35.8337 123.864H0Z" fill="#0F111E"/>
  <path d="M176.974 125.417C168.826 125.417 161.817 123.691 155.948 120.238C150.113 116.751 145.625 111.917 142.483 105.737C139.376 99.5572 137.822 92.4449 137.822 84.4004C137.822 76.2523 139.393 69.1054 142.535 62.9598C145.711 56.7797 150.217 51.9633 156.052 48.5107C161.886 45.0236 168.826 43.28 176.871 43.28C183.81 43.28 189.887 44.5402 195.1 47.0606C200.314 49.581 204.44 53.1199 207.478 57.6773C210.516 62.2347 212.191 67.5863 212.501 73.7319H191.682C191.095 69.7614 189.542 66.5677 187.021 64.1509C184.535 61.6996 181.273 60.4739 177.233 60.4739C173.815 60.4739 170.829 61.4061 168.274 63.2705C165.753 65.1004 163.785 67.7762 162.37 71.2978C160.954 74.8194 160.246 79.0834 160.246 84.0896C160.246 89.1649 160.937 93.4807 162.318 97.0368C163.734 100.593 165.719 103.303 168.274 105.168C170.829 107.032 173.815 107.964 177.233 107.964C179.754 107.964 182.015 107.446 184.018 106.411C186.055 105.375 187.729 103.873 189.041 101.905C190.388 99.9025 191.268 97.5029 191.682 94.7063H212.501C212.156 100.783 210.499 106.134 207.53 110.761C204.595 115.353 200.538 118.943 195.359 121.533C190.18 124.122 184.052 125.417 176.974 125.417Z" fill="#0F111E"/>
  <path d="M255.276 125.417C247.128 125.417 240.12 123.691 234.25 120.238C228.415 116.751 223.927 111.917 220.785 105.737C217.678 99.5572 216.124 92.4449 216.124 84.4004C216.124 76.2523 217.695 69.1054 220.837 62.9598C224.013 56.7797 228.519 51.9633 234.354 48.5107C240.189 45.0236 247.128 43.28 255.173 43.28C262.112 43.28 268.189 44.5402 273.402 47.0606C278.616 49.581 282.742 53.1199 285.78 57.6773C288.818 62.2347 290.493 67.5863 290.803 73.7319H269.984C269.397 69.7614 267.844 66.5677 265.323 64.1509C262.838 61.6996 259.575 60.4739 255.535 60.4739C252.117 60.4739 249.131 61.4061 246.576 63.2705C244.055 65.1004 242.087 67.7762 240.672 71.2978C239.256 74.8194 238.549 79.0834 238.549 84.0896C238.549 89.1649 239.239 93.4807 240.62 97.0368C242.036 100.593 244.021 103.303 246.576 105.168C249.131 107.032 252.117 107.964 255.535 107.964C258.056 107.964 260.317 107.446 262.32 106.411C264.357 105.375 266.031 103.873 267.343 101.905C268.69 99.9025 269.57 97.5029 269.984 94.7063H290.803C290.458 100.783 288.801 106.134 285.832 110.761C282.897 115.353 278.84 118.943 273.661 121.533C268.483 124.122 262.354 125.417 255.276 125.417Z" fill="#0F111E"/>
  <path d="M350.203 153.694V111.123H349.529C348.494 113.333 347.026 115.525 345.127 117.701C343.263 119.841 340.829 121.619 337.825 123.035C334.856 124.45 331.231 125.158 326.95 125.158C320.907 125.158 315.435 123.605 310.532 120.497C305.664 117.355 301.797 112.746 298.932 106.67C296.101 100.558 294.685 93.0664 294.685 84.1932C294.685 75.0784 296.152 67.4999 299.087 61.4579C302.022 55.3814 305.923 50.8412 310.791 47.8375C315.694 44.7992 321.063 43.28 326.898 43.28C331.352 43.28 335.063 44.0396 338.032 45.5588C341.036 47.0434 343.453 48.9078 345.283 51.1519C347.147 53.3616 348.563 55.5367 349.529 57.6773H350.462V44.3158H372.213V153.694H350.203ZM333.941 107.602C337.497 107.602 340.501 106.635 342.952 104.702C345.438 102.734 347.337 99.9888 348.649 96.4672C349.996 92.9455 350.669 88.8197 350.669 84.0896C350.669 79.3596 350.013 75.251 348.701 71.7639C347.389 68.2768 345.49 65.5838 343.004 63.6848C340.518 61.7859 337.497 60.8365 333.941 60.8365C330.316 60.8365 327.26 61.8204 324.774 63.7884C322.289 65.7564 320.407 68.4839 319.129 71.971C317.852 75.4582 317.213 79.4977 317.213 84.0896C317.213 88.7161 317.852 92.8074 319.129 96.3636C320.441 99.8852 322.323 102.647 324.774 104.65C327.26 106.618 330.316 107.602 333.941 107.602Z" fill="#0F111E"/>
  <path d="M433.645 89.9936V44.3158H455.707V123.863H434.525V109.414H433.697C431.901 114.075 428.915 117.821 424.737 120.653C420.594 123.484 415.536 124.899 409.563 124.899C404.246 124.899 399.568 123.691 395.528 121.274C391.489 118.857 388.33 115.422 386.051 110.968C383.807 106.514 382.667 101.18 382.633 94.9653V44.3158H404.695V91.0293C404.729 95.7248 405.99 99.4364 408.475 102.164C410.961 104.891 414.293 106.255 418.471 106.255C421.129 106.255 423.615 105.651 425.928 104.443C428.242 103.2 430.106 101.37 431.521 98.953C432.972 96.5362 433.679 93.5497 433.645 89.9936Z" fill="#0F111E"/>
  <path d="M466.062 123.863V44.3158H488.124V123.863H466.062ZM477.145 34.0616C473.865 34.0616 471.051 32.9741 468.703 30.7989C466.39 28.5893 465.233 25.948 465.233 22.8752C465.233 19.837 466.39 17.2303 468.703 15.0551C471.051 12.8455 473.865 11.7406 477.145 11.7406C480.425 11.7406 483.221 12.8455 485.535 15.0551C487.882 17.2303 489.056 19.837 489.056 22.8752C489.056 25.948 487.882 28.5893 485.535 30.7989C483.221 32.9741 480.425 34.0616 477.145 34.0616Z" fill="#0F111E"/>
</svg>`;
const CSS = `
:root{color-scheme:light;--ink:#0f111e;--paper:#f8f6f0;--cream:#fbf8ef;--green:#2d4a2b;--muted:#535968;--line:#d5d6cf}
*{box-sizing:border-box}html{scroll-behavior:auto}body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.7 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow-wrap:anywhere}
a{color:var(--green);text-underline-offset:.22em}a:hover{text-decoration-thickness:2px}a:focus-visible,[tabindex]:focus-visible{outline:3px solid var(--green);outline-offset:4px}
.skip{position:absolute;left:1rem;top:-8rem;padding:.8rem 1rem;background:var(--cream);color:var(--ink);z-index:2}.skip:focus{top:1rem}
.layout{display:grid;grid-template-columns:17rem minmax(0,1fr);min-height:100vh}.sidebar{background:var(--ink);color:var(--cream);padding:2rem 1.4rem;position:sticky;top:0;height:100vh;overflow-y:auto}
.brand{background:var(--cream);padding:1rem;border-radius:.7rem;width:fit-content;max-width:100%}.brand svg{display:block;width:10rem;max-width:100%;height:auto}.sidebar a{color:var(--cream);display:block;padding:.6rem .7rem;min-height:44px;border-radius:.5rem}.sidebar a:hover{background:#252838}.sidebar a:focus-visible{outline-color:#fbf8ef}
.sidebar ol{list-style:none;padding:0}.sidebar li{margin:.3rem 0}.eyebrow{font-size:.75rem;letter-spacing:.12em;text-transform:uppercase;font-weight:750}.sidebar .eyebrow{color:#d5dbca}.sidebar-note{border-top:1px solid #52555d;padding-top:1rem;font-size:.85rem;color:#e0e3db}
main{min-width:0;width:100%;max-width:80rem;margin:auto;padding:2rem clamp(1rem,4vw,4rem)}.topbar{display:flex;flex-wrap:wrap;justify-content:space-between;gap:1rem;border-bottom:1px solid var(--line);padding-bottom:1rem;color:var(--muted);font-size:.85rem}
.hero{padding:2rem 0}h1{font-size:clamp(2rem,4vw,3.5rem);line-height:1.08;letter-spacing:-.05em;margin:.8rem 0 1.2rem}h2{font-size:clamp(1.4rem,2.5vw,2rem);line-height:1.25;letter-spacing:-.025em}h3{font-size:1.1rem;line-height:1.4}p{margin:.75rem 0 1.2rem}.lead{font-size:1.15rem;max-width:65ch;color:var(--muted)}
.status{display:flex;flex-wrap:wrap;gap:.5rem}.badge{display:inline-block;background:var(--cream);border:1px solid var(--green);color:var(--green);border-radius:2rem;padding:.25rem .7rem;font-size:.75rem;font-weight:750}.draft{background:var(--ink);color:var(--cream);border-color:var(--ink)}
.notice{border-left:4px solid var(--green);padding:1rem 1.3rem;background:#e8eddf;border-radius:0 .8rem .8rem 0}.panel,.document{background:#fff;border:1px solid var(--line);border-radius:1.1rem;padding:clamp(1rem,3vw,2rem);margin:1.5rem 0;min-width:0}.panel>h2,.document h2{margin-top:.6rem}
.document>header{border-bottom:1px solid var(--line);padding-bottom:1rem}.meta{color:var(--muted);font-size:.85rem}.section-nav{background:var(--cream);padding:1rem 1.3rem;border-radius:.7rem;margin:1.5rem 0}.section-nav ul{padding-left:1.2rem;margin:.5rem 0}.section-nav a{display:inline-block;padding:.3rem 0;min-height:44px}
.policy-section{max-width:72ch;margin:2rem 0;scroll-margin-top:1rem}.policy-section p,.summary,.question{white-space:pre-wrap}.document:target,.policy-section:target{outline:2px solid var(--green);outline-offset:6px}.back{display:inline-block;padding:.5rem 0;min-height:44px}
.checklist{padding-left:1.5rem}.checklist>li{padding:.7rem 0 1rem;border-bottom:1px solid var(--line)}.references{font-size:.85rem}.references li{margin:.4rem 0}code{font-family:ui-monospace,monospace;font-size:.85em}pre{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;background:var(--cream);padding:1rem;border:1px solid var(--line);border-radius:.6rem;font-size:.8rem}dl{display:grid;grid-template-columns:9rem minmax(0,1fr);gap:.4rem 1rem}dt{font-weight:650}dd{margin:0}footer{border-top:1px solid var(--line);padding:1.5rem 0;color:var(--muted);font-size:.85rem}kbd{font:inherit;font-weight:650}
@media(max-width:850px){.layout{grid-template-columns:1fr}.sidebar{padding:1.5rem;position:static;height:auto;overflow-y:visible}.sidebar ol{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.2rem .5rem}.sidebar-note{margin-bottom:0}main{padding-top:1.5rem}dl{grid-template-columns:1fr}dd{margin-bottom:.6rem}}
@media(max-width:420px){.sidebar ol{grid-template-columns:1fr}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
@media print{.layout{display:block}.sidebar{background:white;color:var(--ink);position:static;height:auto;overflow-y:visible}.sidebar a{color:var(--ink)}.sidebar-note,.sidebar .eyebrow{color:var(--ink)}main{padding:0}.panel,.document{box-shadow:none}h2,h3{break-after:avoid}.policy-section{max-width:none}.skip{display:none}}
`;
function page(content, sidebar = "") {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><title>Accqui · DRAFT policy owner review</title><style>${CSS}</style></head>
<body><a class="skip" href="#main">Skip to policy review</a><div class="layout"><aside class="sidebar"><div class="brand" role="img" aria-label="Accqui">${BRAND}</div><p class="eyebrow">Policy owner workspace</p>${sidebar}<p class="sidebar-note">Offline review copy<br>DRAFT · review required<br>Not launched</p></aside><main id="main" tabindex="-1">${content}<footer>DRAFT · Review required · Not launched. This HTML reading copy does not approve, publish or activate a policy.</footer></main></div></body></html>\n`;
}
function statuses() {
  return '<div class="status" aria-label="Review status"><span class="badge draft">DRAFT</span><span class="badge">Review required</span><span class="badge">Not launched</span></div>';
}
function renderDocument(document) {
  const { slug, title, summary, sourceVersion, draftHref, sections } = document;
  const id = documentId(slug);
  return `<article class="document" id="${escapeHtml(id)}" aria-labelledby="${escapeHtml(id)}-title" tabindex="-1"><header><p class="eyebrow">Policy draft · ${escapeHtml(slug)}</p><h2 id="${escapeHtml(id)}-title">${escapeHtml(title)}</h2>${statuses()}<p class="summary lead">${escapeHtml(summary)}</p><p class="meta">Source version: <code>${escapeHtml(sourceVersion)}</code> · Proposed route: <code>${escapeHtml(draftHref)}</code></p></header>
<nav class="section-nav" aria-label="${escapeHtml(title)} sections"><strong>In this document</strong><ul>${sections.map((section) => `<li>${link(sectionId(slug, section.id), section.title)}</li>`).join("")}</ul></nav>
${sections.map((section) => `<section class="policy-section" id="${escapeHtml(sectionId(slug, section.id))}" aria-labelledby="${escapeHtml(sectionId(slug, section.id))}-title" tabindex="-1"><h3 id="${escapeHtml(sectionId(slug, section.id))}-title">${escapeHtml(section.title)}</h3>${section.paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("")}</section>`).join("\n")}
${link("policy-index", "Back to policy navigation")}</article>`;
}

/** Accepts the in-memory bundle or JSON.parse of its CLI output. Fixed safe error. */
export function renderPolicyOwnerReviewHtml(input) {
  try {
    const bundle = validatedBundle(input);
    const sidebar = `<nav id="policy-index" aria-label="Policy documents" tabindex="-1"><ol>${bundle.documents.map((document) => `<li>${link(documentId(document.slug), document.title)}</li>`).join("")}</ol>${link("owner-checklist", "Owner review questions")}${link("artifact-proposals", "DRAFT artifact proposals")}</nav>`;
    const questions = bundle.ownerDecisionChecklist.map((item) => `<li><h3>${escapeHtml(item.id)}</h3><span class="badge">${escapeHtml(item.status)}</span><p class="question">${escapeHtml(item.question)}</p><ul class="references">${item.references.map((reference) => `<li>${reference.slug ? link(sectionId(reference.slug, reference.sectionId), `${reference.slug} / ${reference.sectionId}`) : "Source document"} · <code>${escapeHtml(reference.path)}</code></li>`).join("")}</ul></li>`).join("");
    const artifacts = bundle.artifactProposals.map((proposal) => `<section aria-labelledby="artifact-${escapeHtml(proposal.slug)}"><h3 id="artifact-${escapeHtml(proposal.slug)}">${escapeHtml(proposal.purpose)}</h3><span class="badge draft">DRAFT hash</span><dl><dt>Document</dt><dd>${link(documentId(proposal.slug), proposal.slug)}</dd><dt>Proposed route</dt><dd><code>${escapeHtml(proposal.href)}</code></dd><dt>Source version</dt><dd><code>${escapeHtml(proposal.sourceVersion)}</code></dd><dt>Serialization</dt><dd><code>${escapeHtml(proposal.serializationId)}</code></dd><dt>UTF-8 bytes</dt><dd>${escapeHtml(String(proposal.utf8ByteLength))}</dd><dt>DRAFT SHA-256</dt><dd><code>${escapeHtml(proposal.hash.draftSha256)}</code></dd></dl><p class="meta">${escapeHtml(proposal.hash.notice)}</p><h4>Proposed serialized bytes as text</h4><pre><code>${escapeHtml(proposal.artifactText)}</code></pre></section>`).join("\n");
    return page(`<div class="topbar"><span>Rewards &amp; Events / Policy review</span><span>Source version <code>${escapeHtml(bundle.source.version)}</code></span></div>
<header class="hero"><p class="eyebrow">Offline owner review</p><h1>Policy copy.<br>Ready to read.</h1>${statuses()}<p class="lead">Read the eight policy drafts and the open owner questions together.</p><p id="search-help">Search every draft with your browser’s Find command: <kbd>Ctrl+F</kbd> or <kbd>⌘F</kbd>. On a phone, use Find in page. All copy is visible.</p><div class="notice"><strong>DRAFT · Review required · Not launched</strong><p>${escapeHtml(bundle.notice)}</p><p>Source requires review: <code>${escapeHtml(String(bundle.source.requiresReview))}</code>. This reading copy always requires review.</p></div><p class="meta">Source: <code>${escapeHtml(bundle.source.path)}</code></p><p class="meta">${escapeHtml(bundle.privacy)}</p></header>
<section class="panel" id="owner-checklist" aria-labelledby="owner-checklist-title" tabindex="-1"><p class="eyebrow">Open decisions</p><h2 id="owner-checklist-title">Owner review questions</h2><p>These questions come from the bundle. Each still requires owner review.</p><ol class="checklist">${questions}</ol></section>
${bundle.documents.map(renderDocument).join("\n")}
<section class="panel" id="artifact-proposals" aria-labelledby="artifact-proposals-title" tabindex="-1"><p class="eyebrow">Proposed bytes only</p><h2 id="artifact-proposals-title">DRAFT artifact proposals</h2><div class="notice">The hashes below cover the proposed compact UTF-8 JSON, not this HTML or current published pages. Review, accepted artifact sealing and publication reconciliation are separate requirements.</div><p class="meta">${escapeHtml(bundle.serialization.format)}. Encoding: ${escapeHtml(bundle.serialization.encoding)}. BOM: ${escapeHtml(String(bundle.serialization.bom))}. Trailing newline: ${escapeHtml(String(bundle.serialization.trailingNewline))}.</p><p class="meta">${escapeHtml(bundle.serialization.preservation)}</p>${artifacts}</section>`, sidebar);
  } catch {
    throw new InvalidBundle();
  }
}
function errorPage(code) {
  return page(`<header class="hero"><h1>Policy review unavailable</h1>${statuses()}<p>The offline review could not be rendered.</p><p><code>${escapeHtml(code)}</code></p></header>`);
}

/** Loader seam is memory-only for tests. Invalid arguments never load the bundle. */
export function runCli(argv, loadBundle = () => {
  const result = bundleCli([]);
  if (result.exitCode !== 0) throw new InvalidBundle();
  return result.report;
}) {
  if (types.isProxy(argv) || !Array.isArray(argv) || argv.length !== 0
    || Object.getPrototypeOf(argv) !== Array.prototype || Reflect.ownKeys(argv).length !== 1) {
    return { exitCode: 1, html: errorPage("CLI_ARGUMENTS_INVALID") };
  }
  try {
    return { exitCode: 0, html: renderPolicyOwnerReviewHtml(loadBundle()) };
  } catch {
    return { exitCode: 1, html: errorPage("POLICY_REVIEW_BUNDLE_UNAVAILABLE") };
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = runCli(process.argv.slice(2));
  process.stdout.write(result.html);
  process.exitCode = result.exitCode;
}

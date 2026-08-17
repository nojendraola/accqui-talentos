// A build script, not app code. It lives under `scripts/` (which tsconfig
// excludes as a root), and although the unit test imports it, the program's
// `checkJs` is off — so tsc never type-checks this JS body, and the untyped
// `js-yaml` import is a non-issue. That is why there is deliberately NO
// `@ts-nocheck` directive here: it is unnecessary, and
// `@typescript-eslint/ban-ts-comment` (rightly) fails the lint if one is added.
// Keep the logic simple enough that types would add little here.
//
// scripts/check-openapi-drift.mjs — the /v1 contract-vs-code drift gate.
//
// ── WHY THIS EXISTS ────────────────────────────────────────────────────────
// docs/api/v1/openapi.yaml IS the API (see docs/api/v1/README.md). A route that
// ships without an operation, an operation still marked `planned` after its
// handler landed, or an `ApiErrorCode` that exists in code but not in the spec
// are all silent — nobody notices until a generated Swift/Kotlin client is wrong.
// This script makes each of those a CI failure.
//
// No new dependency: it uses the `js-yaml` already present transitively, exactly
// as the README's $ref one-liner did (that check is folded in here as CHECK 3).
//
// Importable: `runChecks()` is exported and has NO side effects, so the unit
// test (tests/unit/openapi-drift.test.ts) can assert it passes. The CLI block at
// the bottom runs ONLY when the file is executed directly.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");
const ROUTES_DIR = join(REPO_ROOT, "src", "app", "api", "v1");
const SPEC_PATH = join(REPO_ROOT, "docs", "api", "v1", "openapi.yaml");
const RESPONSE_TS = join(REPO_ROOT, "src", "lib", "api", "v1", "response.ts");

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

// ── KNOWN UNDOCUMENTED — a debt to clear, NOT a permanent exemption ─────────
// Live route pairs deliberately not yet in the spec. Documenting these is the
// next contract slice; the allowlist exists so this gate lands green on merge
// WITHOUT silently ignoring the drift it is here to catch. MUST be emptied — do
// not add an entry without a governance note in docs/api/v1/README.md. Keys are
// `METHOD <normalised-path>` (path templates normalised to `{}` — see `norm`).
const KNOWN_UNDOCUMENTED = new Set([
  // EMPTY. `GET`/`PATCH /v1/me` and `POST /v1/properties/{}/inspections` are now
  // documented in openapi.yaml, so they are gone from here. `checkAllowlistNotStale`
  // below fails the build if any entry here names an operation the spec already
  // documents — so an operation is either documented OR allowlisted, never both,
  // and this set cannot silently rot into a hole. Add an entry only with a
  // governance note in docs/api/v1/README.md.
]);

/** Collapse every `{param}` to a single `{}` so `{id}` vs `{propertyId}` match. */
const norm = (p) => p.replace(/\{[^}]*\}/g, "{}");

/** Every `route.ts` under src/app/api/v1, recursively. */
function walkRoutes(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkRoutes(full));
    else if (entry === "route.ts") out.push(full);
  }
  return out;
}

/** `.../v1/properties/[propertyId]/rooms/route.ts` -> `/v1/properties/{propertyId}/rooms`. */
function pathFromRouteFile(file) {
  const rel = relative(ROUTES_DIR, dirname(file));
  const segs = rel === "" ? [] : rel.split(sep);
  const mapped = segs.map((s) => s.replace(/^\[(?:\.\.\.)?(.+)\]$/, "{$1}"));
  return "/v1" + (mapped.length ? "/" + mapped.join("/") : "");
}

// Matches the TWO export forms every /v1 handler uses today:
//   export const GET = withActor(...)
//   export async function GET(request) { ... }
// LIMITATION, stated because its failure mode is silent UNDER-detection — the
// exact drift this guards: it does NOT see `export { GET }` re-exports or a
// default-exported handler. No route uses those forms; if one ever does, widen
// this regex rather than trusting a green check.
const METHOD_RE =
  /^export\s+(?:const|async\s+function)\s+(GET|POST|PUT|PATCH|DELETE)\b/gm;

function methodsFromRouteFile(file) {
  const src = readFileSync(file, "utf8");
  const methods = new Set();
  let m;
  while ((m = METHOD_RE.exec(src))) methods.add(m[1]);
  METHOD_RE.lastIndex = 0;
  return methods;
}

/** Every (path, METHOD, x-status) triple declared in the spec's `paths`. */
function specOperations(spec) {
  const ops = [];
  for (const [p, item] of Object.entries(spec.paths ?? {})) {
    if (!item || typeof item !== "object") continue;
    for (const [k, op] of Object.entries(item)) {
      const method = k.toUpperCase();
      if (!HTTP_METHODS.includes(method)) continue;
      ops.push({
        method,
        path: p,
        status: op?.["x-status"] ?? null,
        key: `${method} ${norm(p)}`,
      });
    }
  }
  return ops;
}

// ── CHECK 1: route ↔ operation drift, keyed on (path, METHOD) ──────────────
function checkRoutesVsSpec(spec, errors) {
  const routePairs = new Set();
  for (const file of walkRoutes(ROUTES_DIR)) {
    const key = pathFromRouteFile(file);
    for (const method of methodsFromRouteFile(file)) {
      routePairs.add(`${method} ${norm(key)}`);
    }
  }

  const ops = specOperations(spec);
  const statusByKey = new Map(ops.map((o) => [o.key, o.status]));

  for (const op of ops) {
    const hasHandler = routePairs.has(op.key);
    if (op.status !== "implemented" && op.status !== "planned") {
      errors.push(
        `[route↔op] operation has missing/invalid x-status "${op.status}": ${op.key}`,
      );
    } else if (op.status === "implemented" && !hasHandler) {
      errors.push(`[route↔op] documented "implemented" but no route handler: ${op.key}`);
    } else if (op.status === "planned" && hasHandler) {
      errors.push(
        `[route↔op] handler shipped but operation still x-status: planned — flip it: ${op.key}`,
      );
    }
  }

  for (const pair of routePairs) {
    if (!statusByKey.has(pair) && !KNOWN_UNDOCUMENTED.has(pair)) {
      errors.push(`[route↔op] route handler exists but is undocumented: ${pair}`);
    }
  }
}

// ── CHECK 1b: no STALE allowlist entry ─────────────────────────────────────
// A KNOWN_UNDOCUMENTED entry names a route pair the spec does NOT yet document.
// The moment that operation IS added to the spec, the entry stops shielding a
// real gap and starts hiding future drift on an operation that is supposedly
// covered — so it must be removed. Without this check, `checkRoutesVsSpec`
// simply never consults a documented pair's allowlist entry, and a stale entry
// lingers forever. This makes the stale entry itself a failure.
function checkAllowlistNotStale(spec, errors) {
  const documented = new Set(specOperations(spec).map((o) => o.key));
  for (const entry of KNOWN_UNDOCUMENTED) {
    if (documented.has(entry)) {
      errors.push(
        `[allowlist] stale KNOWN_UNDOCUMENTED entry — the spec now documents it, so remove it: ${entry}`,
      );
    }
  }
}

// ── CHECK 2: ApiErrorCode enum drift (response.ts vs spec) ─────────────────
/** The string literals of the `API_ERROR_CODES = [...] as const` block. */
export function apiErrorCodesFromSource() {
  const src = readFileSync(RESPONSE_TS, "utf8");
  const block = src.match(/API_ERROR_CODES\s*=\s*\[([\s\S]*?)\]\s*as const/);
  if (!block) return null;
  const literals = block[1].match(/"([^"]+)"/g);
  return literals ? literals.map((s) => s.slice(1, -1)) : [];
}

function checkErrorCodeEnum(spec, errors) {
  const fromCode = apiErrorCodesFromSource();
  if (fromCode === null) {
    errors.push("[error-code] could not find `API_ERROR_CODES = [...] as const` in response.ts");
    return;
  }
  const fromSpec = spec.components?.schemas?.ApiErrorCode?.enum;
  if (!Array.isArray(fromSpec)) {
    errors.push("[error-code] spec has no components.schemas.ApiErrorCode.enum array");
    return;
  }
  const codeSet = new Set(fromCode);
  const specSet = new Set(fromSpec);
  const onlyInCode = fromCode.filter((c) => !specSet.has(c));
  const onlyInSpec = fromSpec.filter((c) => !codeSet.has(c));
  if (onlyInCode.length) {
    errors.push(`[error-code] in response.ts but NOT in spec: ${onlyInCode.join(", ")}`);
  }
  if (onlyInSpec.length) {
    errors.push(`[error-code] in spec but NOT in response.ts: ${onlyInSpec.join(", ")}`);
  }
}

// ── CHECK 3: every internal $ref resolves ──────────────────────────────────
function checkRefsResolve(spec, errors) {
  const unresolved = [];
  (function walk(node) {
    if (!node || typeof node !== "object") return;
    if (typeof node.$ref === "string" && node.$ref.startsWith("#/")) {
      const parts = node.$ref
        .slice(2)
        .split("/")
        .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
      let cur = spec;
      for (const k of parts) cur = cur == null ? undefined : cur[k];
      if (cur === undefined) unresolved.push(node.$ref);
    }
    for (const value of Object.values(node)) walk(value);
  })(spec);
  for (const ref of unresolved) errors.push(`[$ref] unresolved: ${ref}`);
}

/**
 * Parse and return the OpenAPI spec object. Exported so a unit test can assert
 * that the code's shapes agree with the contract without re-importing `js-yaml`
 * (which ships no types) into a type-checked `.ts` file.
 */
export function loadSpec() {
  return yaml.load(readFileSync(SPEC_PATH, "utf8"));
}

/**
 * Run all three checks. Pure (reads files, mutates nothing) so a unit test can
 * assert the result. Returns `{ ok, errors }`.
 */
export function runChecks() {
  const errors = [];
  let spec;
  try {
    spec = yaml.load(readFileSync(SPEC_PATH, "utf8"));
  } catch (e) {
    return { ok: false, errors: [`[spec] failed to parse openapi.yaml: ${e.message}`] };
  }
  checkRoutesVsSpec(spec, errors);
  checkAllowlistNotStale(spec, errors);
  checkErrorCodeEnum(spec, errors);
  checkRefsResolve(spec, errors);
  return { ok: errors.length === 0, errors };
}

// ── CLI ─────────────────────────────────────────────────────────────────────
// Runs only when executed directly (`node scripts/check-openapi-drift.mjs`).
// Node 20 has no `import.meta.main`, so compare the resolved entrypoint instead
// — otherwise importing this from the unit test would trigger `process.exit`.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { ok, errors } = runChecks();
  if (ok) {
    console.log("OpenAPI drift check: OK");
    process.exit(0);
  }
  console.error("OpenAPI drift check FAILED:");
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}

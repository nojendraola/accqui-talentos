#!/usr/bin/env node
// GET-only observation for a separately approved deployment. Default CLI is
// plan-only. No login, cookie jar, ADC/gcloud, email, mutation or flag changes.
// Future approved use requires --execute --origin <exact STAGING_ORIGIN>
// --approved-staging-deployment. That switch is an operator acknowledgement;
// it cannot authenticate a deployment or grant private ingress authority.
// Route contracts come from public-policies.spec.ts, RewardsLegalLayout,
// admin/layout, app/layout, app/preferences and api/rewards/overview.
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

// Reuse the canonical target in the existing Rewards staging smoke scripts.
// Deliberately no arbitrary candidate URL, hostname pattern or env override.
export const STAGING_ORIGIN = "https://accqui-rewards-staging.web.app";
export const MAX_RESPONSE_BYTES = 512 * 1024;
export const MAX_REQUEST_MS = 5_000;
export const MAX_RUN_MS = 30_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const POLICY_TITLES = {
  marketing: "Your promotional email choice",
  "company-information": "Company information",
  privacy: "Your data, explained",
  terms: "The Rewards & Events agreement",
  cookies: "Cookies without the guesswork",
  refunds: "Refunds & booking support",
  accessibility: "Everyone should be able to use Accqui",
  "content-standards": "Honest offers & responsible content",
};
const probes = [
  { id: "policy_hub", path: "/legal", kind: "policy", title: "Know where" },
  ...Object.entries(POLICY_TITLES).map(([slug, title]) => ({
    id: `policy_${slug.replaceAll("-", "_")}`, path: `/legal/${slug}`, kind: "policy", title,
  })),
  ...["cookies", "refunds", "accessibility"].map((slug) => ({
    id: `alias_${slug}`, path: `/${slug}`, kind: "alias", destination: `/legal/${slug}`,
  })),
  { id: "signin", path: "/auth/signin?next=%2Fapp%2Freferrals", kind: "auth", title: "Sign in" },
  { id: "signup", path: "/auth/signup?next=%2Fapp%2Freferrals", kind: "auth", title: "Create" },
  { id: "forgot", path: "/auth/forgot", kind: "auth", title: "Reset your password" },
  { id: "reset", path: "/auth/reset", kind: "auth", title: "Pick a new password" },
  { id: "signed_out_admin", path: "/admin/rewards", kind: "admin" },
  { id: "signed_out_holds", path: "/admin/rewards/evidence-holds", kind: "admin" },
  { id: "signed_out_member", path: "/app", kind: "member" },
  { id: "signed_out_preferences", path: "/app/preferences", kind: "preferences" },
  { id: "signed_out_overview", path: "/api/rewards/overview", kind: "api" },
];
export const PROBES = Object.freeze(probes.map((probe) => Object.freeze(probe)));
const LIMITATIONS = Object.freeze([
  Object.freeze({ id: "private_invocation", outcome: "blocked", reason: "no_approved_invoker_flow" }),
  Object.freeze({ id: "authenticated_hold_disabled_state", outcome: "blocked", reason: "requires_authorised_admin_session" }),
  Object.freeze({ id: "authenticated_preferences_disabled_state", outcome: "blocked", reason: "requires_authorised_member_session" }),
  Object.freeze({ id: "enabled_hold_mutations", outcome: "not_run", reason: "get_only" }),
  Object.freeze({ id: "google_provider_proof", outcome: "not_run", reason: "no_login_performed" }),
]);

class Refusal extends Error {
  constructor(code) { super(code); this.code = code; }
}
const refuse = (code) => { throw new Refusal(code); };

export function validateTarget(origin) {
  if (origin !== STAGING_ORIGIN) refuse("target_refused");
  return origin;
}

export function darkSmokePlan() {
  return { mode: "plan", origin: STAGING_ORIGIN, method: "GET", maxRequests: PROBES.length,
    maxResponseBytes: MAX_RESPONSE_BYTES, requestTimeoutMs: MAX_REQUEST_MS, runTimeoutMs: MAX_RUN_MS,
    networkCalls: 0, requiresSeparateDeploymentApproval: true, hostedAcceptance: false,
    checks: PROBES.map(({ id }) => id), limitations: LIMITATIONS };
}

function redirectDestination(location, requestedUrl) {
  // Reject URL-normalisation ambiguities and secret-bearing destinations.
  if (typeof location !== "string" || location.length > 2048 || /[\\\x00-\x20\x7f]/.test(location)
    || !(location.startsWith("/") || location.startsWith(`${STAGING_ORIGIN}/`))
    || /%|(?:^|\/)\.{1,2}(?:\/|$)|\/\//.test(location.startsWith(STAGING_ORIGIN)
      ? location.slice(STAGING_ORIGIN.length).split("?", 1)[0] : location.split("?", 1)[0])) refuse("unsafe_redirect");
  let target;
  try { target = new URL(location, requestedUrl); } catch { refuse("unsafe_redirect"); }
  if (target.origin !== STAGING_ORIGIN || target.username || target.password || target.hash) refuse("unsafe_redirect");
  // No redirected request is sent, even to same-origin auth/signout/callback.
  return target;
}

function documentMarkup(value) {
  return value.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
}

function htmlText(value) {
  return documentMarkup(value).replace(/&amp;|&#38;|&#x26;/gi, "&")
    .replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

function evaluate(probe, { status, type, cache, body, destination }) {
  if (REDIRECTS.has(status)) {
    if (!destination) refuse("unsafe_redirect");
    if (probe.kind === "alias" && destination.pathname === probe.destination && !destination.search) return "expected_redirect";
    if (probe.kind === "admin" && destination.pathname === "/" && !destination.search) return "signed_out_redirect";
    if (["member", "preferences"].includes(probe.kind) && destination.pathname === "/auth/signin"
      && destination.searchParams.getAll("next").length === 1
      && [...destination.searchParams.keys()].every((key) => key === "next")
      && ["/app", ...(probe.kind === "preferences" ? ["/app/preferences"] : [])].includes(destination.searchParams.get("next"))) return "signed_out_redirect";
    refuse("unexpected_redirect");
  }
  // A 404 cannot prove a feature switch, or even that this revision has the route.
  if (probe.kind === "preferences" && status === 404) return "hidden_or_disabled_not_verified";
  if (probe.kind === "api") {
    if (status !== 401 || !/(?:^|,)\s*private\s*(?:,|$)/i.test(cache)
      || !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(cache) || type !== "application/json") refuse("boundary_not_verified");
    let payload;
    try { payload = JSON.parse(body); } catch { refuse("boundary_not_verified"); }
    if (payload?.code !== "rewards_authentication_required") refuse("boundary_not_verified");
    return "signed_out_api_denied";
  }
  if (!["auth", "policy"].includes(probe.kind)) refuse("boundary_not_verified");
  if (status !== 200 || type !== "text/html") refuse("public_route_unavailable");
  const markup = documentMarkup(body);
  const headings = [...markup.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi)].map((match) => htmlText(match[1]));
  if (!headings.some((heading) => heading.includes(probe.title))) refuse("content_not_verified");
  if (probe.kind === "policy" && !/<aside\b[^>]*aria-label=["']Policy review status["'][^>]*>[\s\S]*?prepared for review[\s\S]*?<\/aside\s*>/i.test(markup)) refuse("review_label_missing");
  return probe.kind === "policy" ? "review_preview_observed" : "auth_page_observed_no_login";
}

async function boundedGet(probe, { origin, fetcher, timeoutMs, maxBytes }) {
  const controller = new AbortController();
  const deadline = performance.now() + timeoutMs;
  let response, reader, timer;
  // Cancellation is best-effort and never awaited: hostile stream cancel hooks
  // can hang too. The deadline covers fetch headers AND the complete body.
  const cancel = () => {
    try { void (reader ? reader.cancel() : response?.body?.cancel())?.catch(() => {}); } catch { /* no raw error */ }
  };
  const requestedUrl = new URL(probe.path, origin);
  const operation = async () => {
    response = await fetcher(requestedUrl, { method: "GET", redirect: "manual", credentials: "omit",
      cache: "no-store", referrerPolicy: "no-referrer", signal: controller.signal,
      headers: { accept: probe.kind === "api" ? "application/json" : "text/html" } });
    if (controller.signal.aborted || performance.now() >= deadline) { cancel(); refuse("timeout"); }
    if (response.redirected || (response.url && response.url !== requestedUrl.href)) refuse("automatic_redirect_refused");
    if (!Number.isInteger(response.status) || response.status < 200 || response.status > 599) refuse("invalid_response");
    const length = response.headers.get("content-length");
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) refuse("response_too_large");
    const destination = REDIRECTS.has(response.status)
      ? redirectDestination(response.headers.get("location"), requestedUrl) : null;
    const chunks = [];
    let bytes = 0, chunkCount = 0;
    if (response.body) {
      reader = response.body.getReader();
      while (true) {
        const chunk = await reader.read();
        if (controller.signal.aborted || performance.now() >= deadline) refuse("timeout");
        if (chunk.done) break;
        if (!(chunk.value instanceof Uint8Array)) refuse("invalid_response");
        // Empty/tiny synchronous chunks must not starve the timer indefinitely.
        if (++chunkCount > 4096) refuse("response_too_fragmented");
        bytes += chunk.value.byteLength;
        if (bytes > maxBytes) refuse("response_too_large");
        chunks.push(chunk.value);
      }
    }
    return { status: response.status, destination, body: Buffer.concat(chunks, bytes).toString("utf8"),
      type: (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase(),
      cache: response.headers.get("cache-control") ?? "" };
  };
  try {
    return await Promise.race([operation(), new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); cancel(); reject(new Refusal("timeout")); }, timeoutMs);
    })]);
  } finally { clearTimeout(timer); controller.abort(); cancel(); }
}

/** Fetch injection is for offline tests; never pass a credential-bearing client. */
export async function runDarkSmoke(options = {}) {
  if (!options || Object.getPrototypeOf(options) !== Object.prototype
    || Object.keys(options).some((key) => !["origin", "approvedDeployment", "fetcher", "timeoutMs", "maxBytes", "runTimeoutMs"].includes(key))) refuse("configuration_refused");
  const { origin, approvedDeployment, fetcher = globalThis.fetch, timeoutMs = MAX_REQUEST_MS,
    maxBytes = MAX_RESPONSE_BYTES, runTimeoutMs = MAX_RUN_MS } = options;
  validateTarget(origin);
  if (approvedDeployment !== true || typeof fetcher !== "function") refuse("approval_required");
  for (const [value, max] of [[timeoutMs, MAX_REQUEST_MS], [maxBytes, MAX_RESPONSE_BYTES], [runTimeoutMs, MAX_RUN_MS]]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > max) refuse("configuration_refused");
  }
  const checks = [];
  let networkCalls = 0;
  const deadline = performance.now() + runTimeoutMs;
  for (const probe of PROBES) {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) { checks.push({ id: probe.id, outcome: "failed", reason: "run_timeout" }); break; }
    let result;
    try {
      networkCalls++;
      result = await boundedGet(probe, { origin, fetcher, timeoutMs: Math.min(timeoutMs, remaining), maxBytes });
      // An ingress 401/403 on a public page cannot establish app authorisation.
      if (["policy", "auth"].includes(probe.kind) && [401, 403].includes(result.status)) {
        checks.push({ id: probe.id, outcome: "blocked", reason: "public_access_denied_private_invocation_unavailable", status: result.status });
        break;
      }
      const reason = evaluate(probe, result);
      checks.push({ id: probe.id, outcome: reason === "hidden_or_disabled_not_verified" ? "blocked" : "passed", reason, status: result.status });
    } catch (error) {
      checks.push({ id: probe.id, outcome: "failed", reason: error instanceof Refusal ? error.code : "request_failed" });
      break; // No retry, no follow-up after a safety or transport failure.
    }
  }
  const counts = { passed: 0, failed: 0, blocked: 0 };
  for (const check of checks) counts[check.outcome]++;
  return { mode: "get_only", boundedChecksPassed: checks.length === PROBES.length && counts.passed === PROBES.length,
    hostedAcceptance: false, networkCalls, unattempted: PROBES.length - checks.length, counts, checks, limitations: LIMITATIONS };
}

export async function cli(args, fetcher = globalThis.fetch) {
  try {
    let origin, execute = false, approvedDeployment = false;
    const seen = new Set();
    for (let index = 0; index < args.length; index++) {
      const argument = args[index];
      if (seen.has(argument)) refuse("configuration_refused");
      seen.add(argument);
      if (argument === "--origin") { origin = args[++index]; validateTarget(origin); }
      else if (argument === "--execute") execute = true;
      else if (argument === "--approved-staging-deployment") approvedDeployment = true;
      else if (argument !== "--plan") refuse("configuration_refused");
    }
    if (!execute) return { exitCode: 0, report: darkSmokePlan() };
    if (seen.has("--plan")) refuse("configuration_refused");
    const report = await runDarkSmoke({ origin, approvedDeployment, fetcher });
    return { exitCode: report.boundedChecksPassed ? 0 : report.counts.failed ? 1 : 2, report };
  } catch (error) {
    return { exitCode: 2, report: { mode: "refused", reason: error instanceof Refusal ? error.code : "configuration_refused", hostedAcceptance: false } };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { report, exitCode } = await cli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(report)}\n`);
  process.exitCode = exitCode;
}

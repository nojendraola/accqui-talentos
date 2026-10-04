import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { STAGING_ORIGIN, PROBES, MAX_RESPONSE_BYTES, MAX_REQUEST_MS, MAX_RUN_MS,
  validateTarget, darkSmokePlan, runDarkSmoke, cli } from "../policy-controls-dark-smoke.mjs";

// Offline fixtures encode the inspected routes. They prove verifier behavior,
// never hosted Auth, deployed flags, enabled holds or Google provider authority.
const secret = "secret-cookie-token-person@example.invalid";
const titles = new Map([
  ["/legal", "Know where<br>you stand."],
  ["/legal/marketing", "Your promotional email choice"],
  ["/legal/company-information", "Company information"],
  ["/legal/privacy", "Your data, explained"],
  ["/legal/terms", "The Rewards &amp; Events agreement"],
  ["/legal/cookies", "Cookies without the guesswork"],
  ["/legal/refunds", "Refunds &amp; booking support"],
  ["/legal/accessibility", "Everyone should be able to use Accqui"],
  ["/legal/content-standards", "Honest offers &amp; responsible content"],
  ["/auth/signin", "Sign in to Accqui Rent Rewards"],
  ["/auth/signup", "Create your Accqui Rent Rewards account"],
  ["/auth/forgot", "Reset your password."],
  ["/auth/reset", "Pick a new password."],
]);
const html = (title, review = true) => `<html><body><h1>${title}</h1>${review
  ? '<aside class="legal-review" aria-label="Policy review status">Policy preview · prepared for review, not a replacement for existing published terms.</aside>' : ""}<p>${secret}</p></body></html>`;
const page = (body) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8", "set-cookie": secret } });
const redirect = (location, status = 307) => new Response(secret, { status, headers: { location, "set-cookie": secret } });

function fixture(override = () => undefined) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url: new URL(url), init });
    const replaced = await override(url, init);
    if (replaced !== undefined) return replaced;
    const path = url.pathname;
    if (titles.has(path)) return page(html(titles.get(path)));
    if (["/cookies", "/refunds", "/accessibility"].includes(path)) return redirect(`/legal${path}`);
    if (["/admin/rewards", "/admin/rewards/evidence-holds"].includes(path)) return redirect("/");
    if (["/app", "/app/preferences"].includes(path)) return redirect("/auth/signin?next=/app");
    if (path === "/api/rewards/overview") return new Response(JSON.stringify({ code: "rewards_authentication_required", message: secret }), {
      status: 401, headers: { "content-type": "application/json", "cache-control": "private, no-store", "set-cookie": secret },
    });
    throw new Error(`Unexpected fixture request ${secret}`);
  };
  return { calls, fetcher, options: { origin: STAGING_ORIGIN, approvedDeployment: true, fetcher } };
}

test("target spelling is pinned; production, candidates and ambiguous inputs make zero requests", async () => {
  for (const origin of [undefined, "", null, "https://accqui.com", "https://rewards.accqui.com",
    "https://accqui-rewards-production.web.app", "https://rewards-staging.accqui.com",
    "https://accqui-web-production-candidate-872601241637.europe-west2.run.app",
    `${STAGING_ORIGIN}/`, `${STAGING_ORIGIN}:443`, `${STAGING_ORIGIN}?token=${secret}`,
    `${STAGING_ORIGIN}#fragment`, `${STAGING_ORIGIN}.evil.invalid`, "http://accqui-rewards-staging.web.app",
    "https://user:password@accqui-rewards-staging.web.app", STAGING_ORIGIN.toUpperCase(),
    ` ${STAGING_ORIGIN}`, "https://accqui-rewards-staging.web.app\\@evil.invalid"]) {
    const f = fixture();
    assert.throws(() => validateTarget(origin), { message: "target_refused" });
    await assert.rejects(runDarkSmoke({ ...f.options, origin }), { message: "target_refused" });
    assert.equal(f.calls.length, 0);
  }
});

test("explicit approved deployment is required and credential/options overrides are refused", async () => {
  for (const extra of [{ approvedDeployment: undefined }, { approvedDeployment: "true" }, { headers: { cookie: secret } },
    { token: secret }, { memberToken: secret }, { candidateOrigin: STAGING_ORIGIN }, { paths: ["/auth/signout"] },
    { timeoutMs: MAX_REQUEST_MS + 1 }, { maxBytes: MAX_RESPONSE_BYTES + 1 }, { runTimeoutMs: MAX_RUN_MS + 1 },
    { timeoutMs: 0 }, { maxBytes: NaN }, { runTimeoutMs: 1.5 }]) {
    const f = fixture();
    await assert.rejects(runDarkSmoke({ ...f.options, ...extra }));
    assert.equal(f.calls.length, 0);
  }
});

test("complete offline run observes review previews and signed-out boundaries with GET only", async () => {
  const f = fixture();
  const result = await runDarkSmoke(f.options);
  assert.equal(result.boundedChecksPassed, true);
  assert.equal(result.hostedAcceptance, false);
  assert.deepEqual(result.counts, { passed: 21, failed: 0, blocked: 0 });
  assert.equal(result.networkCalls, 21);
  assert.equal(new Set(f.calls.map(({ url }) => url.href)).size, 21);
  for (const { url, init } of f.calls) {
    assert.equal(url.origin, STAGING_ORIGIN);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "manual");
    assert.equal(init.credentials, "omit");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.cache, "no-store");
    assert.deepEqual(Object.keys(init.headers), ["accept"]);
    assert.equal(init.body, undefined);
    assert.equal(init.signal.aborted, true);
    assert.doesNotMatch(url.pathname, /signout|callback|unsubscribe|delete|session/);
  }
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
  assert.deepEqual(result.limitations.map(({ outcome }) => outcome), ["blocked", "blocked", "blocked", "not_run", "not_run"]);
  assert.equal(result.limitations.find(({ id }) => id === "google_provider_proof").reason, "no_login_performed");
});

for (const location of ["https://accqui.com/legal", "https://rewards.accqui.com/legal", "https://evil.invalid/",
  "//evil.invalid/", "/\\evil.invalid", "/legal/../auth/signout", "/%2e%2e/auth/signout", "/legal#token",
  "https://user:password@accqui-rewards-staging.web.app/legal", "https://accqui-rewards-staging.web.app:443/legal",
  "https://accqui-rewards-staging.web.app.evil.invalid/legal", `https://evil.invalid/?token=${secret}`,
  "/le\tgal", "javascript:alert(1)", "", `/${"x".repeat(2049)}`]) {
  test(`rejects malicious/production redirect case ${location.length < 100 ? location.replace(secret, "[redacted]") : "oversize"}`, async () => {
    const f = fixture(() => redirect(location));
    const result = await runDarkSmoke(f.options);
    assert.equal(result.boundedChecksPassed, false);
    assert.equal(result.checks[0].reason, "unsafe_redirect");
    assert.equal(f.calls.length, 1);
    assert.doesNotMatch(JSON.stringify(result), /evil\.invalid|token=|password|secret-cookie/);
  });
}

test("even same-origin redirect to a mutating GET handler is never followed", async () => {
  const f = fixture(() => redirect("/auth/signout"));
  const result = await runDarkSmoke(f.options);
  assert.equal(result.checks[0].reason, "unexpected_redirect");
  assert.equal(f.calls.length, 1);
});

test("automatic redirects and mismatched effective URLs are refused", async () => {
  for (const props of [{ redirected: true }, { url: "https://accqui.com/legal" }, { url: `${STAGING_ORIGIN}/auth/signin` }]) {
    const f = fixture(() => {
      const response = page(html("Know where"));
      for (const [key, value] of Object.entries(props)) Object.defineProperty(response, key, { value });
      return response;
    });
    const result = await runDarkSmoke(f.options);
    assert.equal(result.checks[0].reason, "automatic_redirect_refused");
    assert.equal(f.calls.length, 1);
  }
});

test("safe alias redirects support only the inspected same-origin destination", async () => {
  const f = fixture((url) => url.pathname === "/cookies" ? redirect(`${STAGING_ORIGIN}/legal/cookies`, 308) : undefined);
  assert.equal((await runDarkSmoke(f.options)).boundedChecksPassed, true);
  assert.equal(f.calls.filter(({ url }) => url.pathname === "/legal/cookies").length, 1);
  const bad = fixture((url) => url.pathname === "/cookies" ? redirect("/auth/signout") : undefined);
  assert.equal((await runDarkSmoke(bad.options)).checks.at(-1).reason, "unexpected_redirect");
});

test("private ingress denial blocks application checks and never borrows member authority", async () => {
  for (const status of [401, 403]) {
    const f = fixture(() => new Response(secret, { status }));
    const result = await runDarkSmoke(f.options);
    assert.equal(result.boundedChecksPassed, false);
    assert.equal(result.checks[0].outcome, "blocked");
    assert.equal(result.checks[0].reason, "public_access_denied_private_invocation_unavailable");
    assert.equal(f.calls.length, 1);
    assert.equal(result.counts.passed, 0);
    assert.doesNotMatch(JSON.stringify(result), /secret-cookie/);
  }
});

test("preferences 404 is honestly hidden/disabled-unverified, never enabled-path acceptance", async () => {
  const f = fixture((url) => url.pathname === "/app/preferences" ? new Response(secret, { status: 404 }) : undefined);
  const result = await runDarkSmoke(f.options);
  assert.equal(result.boundedChecksPassed, false);
  assert.deepEqual(result.checks.find(({ id }) => id === "signed_out_preferences"), {
    id: "signed_out_preferences", outcome: "blocked", reason: "hidden_or_disabled_not_verified", status: 404,
  });
  assert.equal(result.checks.at(-1).reason, "signed_out_api_denied");
});

test("hold switched-off HTML still fails signed-out admin boundary; 404/503 do not prove a gate", async () => {
  for (const status of [200, 404, 503]) {
    const f = fixture((url) => url.pathname === "/admin/rewards/evidence-holds"
      ? new Response(html("Evidence hold controls are switched off"), { status, headers: { "content-type": "text/html" } }) : undefined);
    const result = await runDarkSmoke(f.options);
    assert.equal(result.checks.at(-1).id, "signed_out_holds");
    assert.equal(result.checks.at(-1).outcome, "failed");
    assert.equal(result.checks.at(-1).reason, "boundary_not_verified");
  }
});

test("member HTTP 200 and arbitrary admin/member destinations cannot count as denial", async () => {
  for (const [path, response] of [["/app", page(html("Rewards dashboard"))],
    ["/app", redirect("/auth/signin?next=https%3A%2F%2Faccqui.com")],
    ["/app", redirect(`/auth/signin?next=/app&token=${secret}`)],
    ["/admin/rewards", redirect("/auth/signin")]]) {
    const f = fixture((url) => url.pathname === path ? response : undefined);
    const result = await runDarkSmoke(f.options);
    assert.equal(result.checks.at(-1).outcome, "failed");
    assert.equal(result.boundedChecksPassed, false);
    assert.doesNotMatch(JSON.stringify(result), /secret-cookie/);
  }
});

test("overview needs exact unsigned JSON error and private/no-store; outage is not auth proof", async () => {
  for (const [status, cache, body, type] of [[503, "private, no-store", "{}", "application/json"],
    [401, "public, max-age=10", '{"code":"rewards_authentication_required"}', "application/json"],
    [401, "private", '{"code":"rewards_authentication_required"}', "application/json"],
    [401, "private, no-store", "{}", "application/json"], [401, "private, no-store", secret, "text/html"]]) {
    const f = fixture((url) => url.pathname === "/api/rewards/overview" ? new Response(body, {
      status, headers: { "content-type": type, "cache-control": cache },
    }) : undefined);
    assert.equal((await runDarkSmoke(f.options)).checks.at(-1).reason, "boundary_not_verified");
  }
});

test("review label and actual h1 distinguish draft page from generic success/error payload", async () => {
  for (const [body, reason] of [[html("Know where", false), "review_label_missing"],
    [html("Sign in"), "content_not_verified"],
    [`<script>${html("Know where")}</script>`, "content_not_verified"],
    [`<html><!--${html("Know where")}--></html>`, "content_not_verified"]]) {
    const f = fixture(() => page(body));
    const result = await runDarkSmoke(f.options);
    assert.equal(result.checks[0].reason, reason);
  }
});

test("oversize content-length is refused before body read and canceled", async () => {
  let canceled = false, pulls = 0;
  const stream = new ReadableStream({ pull() { pulls++; }, cancel() { canceled = true; } }, { highWaterMark: 0 });
  const f = fixture(() => new Response(stream, { headers: { "content-length": String(MAX_RESPONSE_BYTES + 1) } }));
  const result = await runDarkSmoke(f.options);
  assert.equal(result.checks[0].reason, "response_too_large");
  assert.equal(pulls, 0);
  assert.equal(canceled, true);
});

test("stream byte limit applies without a length or despite lying/compressed length", async () => {
  for (const headers of [{}, { "content-length": "1", "content-encoding": "gzip" }]) {
    let canceled = false;
    const stream = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(300)); }, cancel() { canceled = true; } });
    const f = fixture(() => new Response(stream, { headers }));
    const result = await runDarkSmoke({ ...f.options, maxBytes: 512 });
    assert.equal(result.checks[0].reason, "response_too_large");
    assert.equal(canceled, true);
    assert.equal(f.calls.length, 1);
  }
});

test("deadline bounds hung fetch and hung body, including a hung cancel hook", async () => {
  for (const fetcher of [async () => new Promise(() => {}), async () => new Response(new ReadableStream({
    pull() {}, cancel() { return new Promise(() => {}); },
  }))]) {
    const start = performance.now();
    const result = await runDarkSmoke({ origin: STAGING_ORIGIN, approvedDeployment: true, fetcher, timeoutMs: 15 });
    assert.equal(result.checks[0].reason, "timeout");
    assert.equal(result.networkCalls, 1);
    assert.ok(performance.now() - start < 1000);
  }
});

test("unending empty/tiny chunks cannot starve deadlines", async () => {
  let canceled = false;
  const f = fixture(() => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(0)); }, cancel() { canceled = true; },
  })));
  const result = await runDarkSmoke({ ...f.options, timeoutMs: 100 });
  assert.ok(["response_too_fragmented", "timeout"].includes(result.checks[0].reason));
  assert.equal(canceled, true);
});

test("late fetch settlement is canceled after timeout without leaking errors", async () => {
  let resolve, canceled = false;
  const pending = new Promise((done) => { resolve = done; });
  const result = await runDarkSmoke({ origin: STAGING_ORIGIN, approvedDeployment: true, fetcher: () => pending, timeoutMs: 10 });
  assert.equal(result.checks[0].reason, "timeout");
  resolve(new Response(new ReadableStream({ cancel() { canceled = true; } })));
  await new Promise((done) => setImmediate(done));
  assert.equal(canceled, true);
});

test("whole-run budget bounds a sequence of individually timely responses", async () => {
  const f = fixture(async (url) => { await new Promise((done) => setTimeout(done, 8)); return page(html(titles.get(url.pathname))); });
  const result = await runDarkSmoke({ ...f.options, timeoutMs: 100, runTimeoutMs: 20 });
  assert.equal(result.boundedChecksPassed, false);
  assert.ok(["timeout", "run_timeout"].includes(result.checks.at(-1).reason));
  assert.ok(f.calls.length < PROBES.length);
});

test("network and body failures emit only fixed safe codes", async () => {
  for (const fetcher of [async () => { throw new Error(secret); },
    async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(secret)); } }))]) {
    const result = await runDarkSmoke({ origin: STAGING_ORIGIN, approvedDeployment: true, fetcher });
    assert.equal(result.checks[0].reason, "request_failed");
    assert.doesNotMatch(JSON.stringify(result), /secret-cookie|example\.invalid|Error/);
  }
});

test("CLI is plan-only by default; execute requires exact origin plus explicit approval", async () => {
  const f = fixture();
  for (const args of [[], ["--plan"], ["--origin", STAGING_ORIGIN]]) {
    const result = await cli(args, f.fetcher);
    assert.equal(result.exitCode, 0);
    assert.deepEqual(result.report, darkSmokePlan());
  }
  for (const args of [["--execute"], ["--execute", "--origin", STAGING_ORIGIN],
    ["--execute", "--approved-staging-deployment"], ["--origin", "https://accqui.com"],
    ["--token", secret], ["--plan", "--execute"], ["--origin", STAGING_ORIGIN, "--origin", STAGING_ORIGIN]]) {
    const result = await cli(args, f.fetcher);
    assert.equal(result.exitCode, 2);
    assert.equal(result.report.mode, "refused");
    assert.doesNotMatch(JSON.stringify(result.report), /secret-cookie|accqui\.com/);
  }
  assert.equal(f.calls.length, 0);
  const result = await cli(["--execute", "--origin", STAGING_ORIGIN, "--approved-staging-deployment"], f.fetcher);
  assert.equal(result.exitCode, 0);
  assert.equal(result.report.hostedAcceptance, false);
});

test("CLI failure and blocked exits differ; native guarded CLI does not contact a host", async () => {
  const args = ["--execute", "--origin", STAGING_ORIGIN, "--approved-staging-deployment"];
  assert.equal((await cli(args, fixture(() => new Response(null, { status: 403 })).fetcher)).exitCode, 2);
  assert.equal((await cli(args, fixture(() => redirect("https://accqui.com/")).fetcher)).exitCode, 1);
  const script = fileURLToPath(new URL("../policy-controls-dark-smoke.mjs", import.meta.url));
  for (const [argv, status, mode] of [[[], 0, "plan"], [["--execute"], 2, "refused"],
    [["--execute", "--origin", "https://accqui.com", "--approved-staging-deployment"], 2, "refused"]]) {
    const child = spawnSync(process.execPath, [script, ...argv], { encoding: "utf8", timeout: 1000 });
    assert.equal(child.status, status);
    assert.equal(child.stderr, "");
    assert.equal(JSON.parse(child.stdout).mode, mode);
  }
});

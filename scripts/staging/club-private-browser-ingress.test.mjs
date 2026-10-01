// Default: pure injected-CDP tests only. No browsers, network or credentials.
// Opt-in raw-protocol loopback probe is separate and is not hosted acceptance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WEB_ORIGIN, SERVICE_NAME, TOKEN_TIMEOUT_MAX_MS, PrivateBrowserIngressError,
  validateServiceMetadata, privateBrowserConfiguration, createPrivateBrowserIngress } from "./club-private-browser-ingress.mjs";

// EXAMPLE ONLY: this is neither a live URL nor observed hosted service metadata.
const canonical = `https://${SERVICE_NAME}-fixturehash12-nw.a.run.app`;
const metadata = { name: `projects/accqui-rewards-staging/locations/europe-west2/services/${SERVICE_NAME}`, uri: canonical };
const now = Date.UTC(2026, 9, 1);
function token(patch = {}, header = { alg: "RS256" }) {
  return `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${Buffer.from(JSON.stringify({
    aud: canonical, iss: "https://accounts.google.com", exp: now / 1000 + 3600, ...patch,
  })).toString("base64url")}.TEST_ONLY_NON_VERIFIED_SIGNATURE`;
}
function paused(id = "fixture-request-1", url = `${WEB_ORIGIN}/app`, headers = { Authorization: "Bearer TEST_ONLY_MEMBER", Cookie: "fixture-cookie=unchanged", Accept: "text/html" }) {
  return { requestId: id, request: { url, method: "POST", postData: "TEST_ONLY_UNMODIFIED_BODY", headers }, resourceType: "Document", frameId: "fixture-frame" };
}
function harness(patch = {}) {
  const page = new EventEmitter();
  const context = new EventEmitter();
  const cdp = new EventEmitter();
  const calls = [];
  let contextCalls = 0;
  let sessionCalls = 0;
  let tokenCalls = 0;
  let closes = 0;
  context.pages = () => [];
  context.newPage = async () => page;
  context.close = async () => { closes++; context.emit("close"); };
  cdp.send = async (method, params) => { calls.push({ method, params: structuredClone(params) }); return {}; };
  cdp.detach = async () => { calls.push({ method: "detach" }); };
  return { page, context, cdp, calls,
    get contextCalls() { return contextCalls; }, get sessionCalls() { return sessionCalls; },
    get tokenCalls() { return tokenCalls; }, get closes() { return closes; },
    options: { mode: "bind", serviceMetadata: metadata, now: () => now,
      createContext: async (options) => { contextCalls++; calls.push({ method: "newContext", options }); return context; },
      createCDPSession: async (boundPage) => { sessionCalls++; assert.equal(boundPage, page); return cdp; },
      keylessTokenProvider: async (aud, { signal }) => { tokenCalls++; assert.equal(aud, canonical); assert.ok(signal instanceof AbortSignal); return token(); }, ...patch },
  };
}
async function emit(h, ingress, event) {
  h.cdp.emit("Fetch.requestPaused", event);
  await ingress.drain();
}
function continued(h) { return h.calls.filter((call) => call.method === "Fetch.continueRequest"); }
function blocked(h) { return h.calls.filter((call) => call.method === "Fetch.failRequest"); }
function safeError(error) {
  assert.ok(error instanceof PrivateBrowserIngressError);
  assert.equal(error.message, "Private browser ingress is unavailable.");
  assert.equal(error.cause, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(error)), { name: "PrivateBrowserIngressError", code: "private_browser_ingress_unavailable" });
  return true;
}

test("default factory is plan-only, calls no context/session/token dependency", async () => {
  const h = harness();
  const plan = await createPrivateBrowserIngress({ ...h.options, mode: undefined });
  assert.equal(plan.mode, "plan"); assert.equal(plan.hostedAcceptance, false);
  assert.equal(plan.targetOrigin, WEB_ORIGIN); assert.equal(plan.audience, canonical);
  assert.deepEqual([h.contextCalls, h.sessionCalls, h.tokenCalls], [0, 0, 0]);
  assert.equal((await createPrivateBrowserIngress()).audience, null);
});
test("CLI is plan-only and rejects execution/input switches without reflecting their values", () => {
  const filename = fileURLToPath(new URL("./club-private-browser-ingress.mjs", import.meta.url));
  const plan = JSON.parse(execFileSync(process.execPath, [filename], { encoding: "utf8" }));
  assert.deepEqual(plan, { event: "club_private_browser_ingress_plan", schemaVersion: 1, mode: "plan", hostedAcceptance: false,
    browserLaunched: false, credentialCalls: 0, networkCalls: 0, requiresIndependentlyVerifiedServiceMetadata: true });
  const refusal = spawnSync(process.execPath, [filename, "--execute", "PRIVATE_INPUT"], { encoding: "utf8" });
  assert.equal(refusal.status, 1); assert.equal(refusal.stdout, "");
  assert.equal(refusal.stderr, "Private browser ingress is unavailable.\n");
});

test("canonical audience comes only from pinned same-service metadata, never inferred from target", () => {
  assert.deepEqual(validateServiceMetadata(metadata), { name: metadata.name, audience: canonical });
  assert.equal(validateServiceMetadata({ ...metadata, uri: WEB_ORIGIN }).audience, WEB_ORIGIN);
  assert.equal(validateServiceMetadata({ ...metadata, name: metadata.name.replace("accqui-rewards-staging", "872601241637") }).audience, canonical);
  assert.notEqual(canonical, WEB_ORIGIN);
});
for (const patch of [
  { name: "projects/production/locations/europe-west2/services/accqui-web-production" },
  { name: metadata.name.replace("europe-west2", "us-central1") },
  { name: metadata.name.replace(SERVICE_NAME, `${SERVICE_NAME}-other`) },
  { uri: "https://accqui.com" }, { uri: `${canonical}/` }, { uri: `${canonical}:8443` }, { uri: `${canonical}:443` },
  { uri: `${canonical}?q=PRIVATE` }, { uri: `${canonical}#PRIVATE` }, { uri: canonical.replace("https://", "http://") },
  { uri: canonical.replace("https://", "https://PRIVATE@") }, { uri: canonical.replace("https://", "https://tag---") },
  { uri: canonical.replace(SERVICE_NAME, `${SERVICE_NAME}-other`) }, { uri: `${canonical}.evil.test` },
  { uri: canonical.replace("-nw.a.run.app", "-uc.a.run.app") }, { verified: true },
]) test(`rejects mismatched service metadata case ${JSON.stringify(patch).slice(0, 60)}`, () => {
  assert.throws(() => validateServiceMetadata({ ...metadata, ...patch }), safeError);
});

test("context is SW-blocked, uncaptured/nonpersistent, with no global headers or fixture mocking", () => {
  const config = privateBrowserConfiguration();
  assert.deepEqual(config.contextOptions, { baseURL: WEB_ORIGIN, serviceWorkers: "block", acceptDownloads: false, viewport: { width: 390, height: 844 } });
  assert.deepEqual(config.testOptions, { retries: 0, trace: "off", video: "off", screenshot: "off" });
  assert.ok(Object.isFrozen(config.contextOptions));
  assert.ok(Object.isFrozen(config.contextOptions.viewport));
  assert.equal(privateBrowserConfiguration({ viewport: { width: 1280, height: 800 } }).contextOptions.viewport.width, 1280);
});
for (const override of [
  { serviceWorkers: "allow" }, { trace: "on" }, { trace: "off" }, { recordHar: undefined }, { recordHar: { path: "PRIVATE" } },
  { storageState: undefined }, { storageState: "PRIVATE" }, { extraHTTPHeaders: {} }, { recordVideo: {} },
  { retries: 1 }, { ignoreHTTPSErrors: true }, { httpCredentials: {} }, { proxy: {} }, { logger: {} },
  { viewport: { width: 0, height: 844 } }, { viewport: { width: 390, height: 844, extra: true } },
]) test(`rejects unsafe/unknown browser option ${Object.keys(override)[0]} ${JSON.stringify(override)}`, () => {
  assert.throws(() => privateBrowserConfiguration(override), safeError);
});

test("bind requires real dependency contracts and explicit metadata before creating anything", async () => {
  for (const patch of [{ serviceMetadata: undefined }, { keylessTokenProvider: undefined }, { createContext: undefined }, { createCDPSession: undefined },
    { mode: "execute" }, { tokenTimeoutMs: 0 }, { tokenTimeoutMs: TOKEN_TIMEOUT_MAX_MS + 1 }, { now: 123 }, { redirectSafe: true }]) {
    const h = harness(patch);
    await assert.rejects(createPrivateBrowserIngress(h.options), safeError);
    assert.equal(h.contextCalls, 0); assert.equal(h.tokenCalls, 0);
  }
});
test("protocol/debug credential logging switches are refused before context creation", async () => {
  for (const name of ["DEBUG", "PWDEBUG", "PW_TEST_TRACE"]) {
    const previous = process.env[name];
    try {
      process.env[name] = "enabled";
      const h = harness();
      await assert.rejects(createPrivateBrowserIngress(h.options), safeError);
      assert.equal(h.contextCalls, 0); assert.equal(h.tokenCalls, 0);
    } finally {
      if (previous === undefined) delete process.env[name]; else process.env[name] = previous;
    }
  }
});
test("bind creates one fresh context/page and enables only exact-origin REQUEST-stage Fetch", async () => {
  const h = harness(); const ingress = await createPrivateBrowserIngress(h.options);
  assert.equal(ingress.page, h.page);
  assert.deepEqual(h.calls, [
    { method: "newContext", options: privateBrowserConfiguration().contextOptions },
    { method: "Fetch.enable", params: { patterns: [{ urlPattern: `${WEB_ORIGIN}/*`, requestStage: "Request" }], handleAuthRequests: false } },
  ]);
  assert.equal(h.tokenCalls, 0); ingress.assertHealthy();
  await ingress.close();
  assert.deepEqual(h.calls.at(-1), { method: "detach" });
});

test("per-request native CDP override preserves all member/cookie headers and never changes URL/method/body", async () => {
  const h = harness(); const ingress = await createPrivateBrowserIngress(h.options);
  const event = paused(); const original = structuredClone(event);
  await emit(h, ingress, event);
  assert.deepEqual(event, original);
  assert.deepEqual(continued(h), [{ method: "Fetch.continueRequest", params: {
    requestId: event.requestId,
    headers: [...Object.entries(event.request.headers).map(([name, value]) => ({ name, value })), { name: "X-Serverless-Authorization", value: `Bearer ${token()}` }],
  } }]);
  assert.equal(h.tokenCalls, 1); assert.equal(blocked(h).length, 0);
  assert.deepEqual(ingress.summary(), { continued: 1, blocked: 0, tokenCalls: 1, failed: false, closed: false, hostedAcceptance: false });
  await ingress.close();
});

test("anonymous private-web resources get ingress auth but no invented member auth/cookie", async () => {
  const h = harness(); const ingress = await createPrivateBrowserIngress(h.options);
  await emit(h, ingress, paused("anonymous", `${WEB_ORIGIN}/_next/static/fixture.js`, { Accept: "*/*" }));
  assert.deepEqual(continued(h)[0].params.headers.map((entry) => entry.name), ["Accept", "X-Serverless-Authorization"]);
  await ingress.close();
});

test("same-origin redirected hop is independently checked and gets its own requestId override", async () => {
  const h = harness(); const ingress = await createPrivateBrowserIngress(h.options);
  await emit(h, ingress, paused("first"));
  await emit(h, ingress, { ...paused("second", `${WEB_ORIGIN}/auth/signin`), redirectedRequestId: "first" });
  assert.equal(h.tokenCalls, 2);
  assert.deepEqual(continued(h).map((call) => call.params.requestId), ["first", "second"]);
  assert.equal(h.calls.some((call) => ["Fetch.fulfillRequest", "Fetch.getResponseBody", "Network.setExtraHTTPHeaders"].includes(call.method)), false);
  await ingress.close();
});

for (const url of [
  "https://accounts.google.com/signin", "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword", "https://example.test/collect",
  `${WEB_ORIGIN}.evil.test/`, WEB_ORIGIN.replace(SERVICE_NAME, `${SERVICE_NAME}-other`) + "/", WEB_ORIGIN.replace("https://", "https://tag---") + "/",
  `${WEB_ORIGIN}:8443/`, `${WEB_ORIGIN}:443/`, WEB_ORIGIN.replace("https://", "http://") + "/", WEB_ORIGIN.replace("https://", "https://PRIVATE@") + "/",
  WEB_ORIGIN.toUpperCase() + "/", `${WEB_ORIGIN}/app#PRIVATE`, `${WEB_ORIGIN}\\evil.test/`,
]) test(`unexpected/cross-origin paused request never gets an IAM token (${url})`, async () => {
  const h = harness(); const ingress = await createPrivateBrowserIngress(h.options);
  await emit(h, ingress, { ...paused("unexpected", url), redirectedRequestId: "first" });
  assert.equal(h.tokenCalls, 0); assert.equal(continued(h).length, 0);
  assert.deepEqual(blocked(h), [{ method: "Fetch.failRequest", params: { requestId: "unexpected", errorReason: "BlockedByClient" } }]);
  assert.throws(ingress.assertHealthy, safeError); await ingress.close();
});

for (const invalid of ["", "RAW_PRIVATE_TOKEN", "a.b.c", "a".repeat(16_385), token({ exp: now / 1000 }), token({ exp: now / 1000 + 30 }),
  token({ exp: "invalid" }), token({ aud: WEB_ORIGIN }), token({ aud: [canonical] }), token({ iss: "https://evil.test" }), token({}, { alg: "none" })]) {
  test(`malformed/expired/wrong-audience token rejected without continuation (case ${invalid.length})`, async () => {
    const h = harness({ keylessTokenProvider: async () => invalid });
    const ingress = await createPrivateBrowserIngress(h.options);
    await emit(h, ingress, paused());
    assert.equal(continued(h).length, 0); assert.equal(blocked(h).length, 1);
    assert.throws(ingress.assertHealthy, safeError);
    assert.equal(JSON.stringify(ingress.summary()).includes("PRIVATE"), false);
    await ingress.close();
  });
}

test("provider errors sanitize and fail closed without blind token/HTTP retries", async () => {
  let attempts = 0;
  const h = harness({ keylessTokenProvider: async () => { attempts++; throw new Error(`PRIVATE_IDENTITY ${canonical} ${token()}`); } });
  const ingress = await createPrivateBrowserIngress(h.options);
  await emit(h, ingress, paused());
  assert.equal(attempts, 1); assert.equal(continued(h).length, 0); assert.equal(blocked(h).length, 1);
  assert.throws(ingress.assertHealthy, safeError); await ingress.close();
});
test("hung token retrieval is capped, aborts the provider, and never continues a late result", async () => {
  let signal; let resolve;
  const h = harness({ tokenTimeoutMs: 10, keylessTokenProvider: async (_aud, input) => {
    signal = input.signal; return new Promise((done) => { resolve = done; });
  } });
  const ingress = await createPrivateBrowserIngress(h.options);
  await emit(h, ingress, paused());
  assert.equal(signal.aborted, true); assert.equal(continued(h).length, 0); assert.equal(blocked(h).length, 1);
  resolve(token()); await new Promise((done) => setImmediate(done));
  assert.equal(continued(h).length, 0); await ingress.close();
});
test("duplicate paused event is not a second continuation/provider call", async () => {
  const h = harness(); const ingress = await createPrivateBrowserIngress(h.options);
  await emit(h, ingress, paused());
  await emit(h, ingress, paused());
  assert.equal(h.tokenCalls, 1); assert.equal(continued(h).length, 1); assert.equal(blocked(h).length, 0);
  assert.throws(ingress.assertHealthy, safeError); await ingress.close();
});
test("ambiguous native continuation failure closes context and never repeats/disposes the command", async () => {
  const h = harness(); const originalSend = h.cdp.send;
  h.cdp.send = async (method, params) => { await originalSend(method, params); if (method === "Fetch.continueRequest") throw new Error("PRIVATE_PROTOCOL_DETAIL"); return {}; };
  const ingress = await createPrivateBrowserIngress(h.options);
  await emit(h, ingress, paused());
  assert.equal(continued(h).length, 1); assert.equal(blocked(h).length, 0);
  assert.equal(h.closes, 1); assert.throws(ingress.assertHealthy, safeError); await ingress.close();
});
test("request/header snapshots cannot be changed during token wait", async () => {
  let resolve; let entered;
  const ready = new Promise((done) => { entered = done; });
  const h = harness({ keylessTokenProvider: async () => { entered(); return new Promise((done) => { resolve = done; }); } });
  const ingress = await createPrivateBrowserIngress(h.options);
  const event = paused(); h.cdp.emit("Fetch.requestPaused", event); await ready;
  event.request.url = "https://evil.test/collect"; event.request.headers.Authorization = "Bearer overwritten";
  resolve(token()); await ingress.drain();
  assert.equal(continued(h)[0].params.headers[0].value, "Bearer TEST_ONLY_MEMBER");
  assert.equal("url" in continued(h)[0].params, false);
  await ingress.close();
});
for (const patch of [
  { responseStatusCode: 302 }, { request: { url: `${WEB_ORIGIN}/app`, headers: { "X-SERVERLESS-AUTHORIZATION": "PRIVATE_BROWSER_TOKEN" } } },
  { request: { url: `${WEB_ORIGIN}/app`, headers: { "bad\nheader": "PRIVATE" } } },
]) test("response-stage/smuggled/malformed header event is refused before provider", async () => {
  const h = harness(); const ingress = await createPrivateBrowserIngress(h.options);
  await emit(h, ingress, { ...paused(), ...patch });
  assert.equal(h.tokenCalls, 0); assert.equal(continued(h).length, 0);
  await ingress.close();
});
for (const event of ["page", "serviceworker", "worker", "close"]) test(`unexpected target/session event ${event} fails the one-page session closed`, async () => {
  const h = harness(); const ingress = await createPrivateBrowserIngress(h.options);
  (event === "close" ? h.cdp : event === "worker" ? h.page : h.context).emit(event);
  assert.throws(ingress.assertHealthy, safeError); await ingress.close();
  assert.equal(h.closes, 1); assert.equal(h.tokenCalls, 0);
});
test("reused context and setup failures are sanitized and cleaned up without retries", async () => {
  const h = harness(); h.context.pages = () => [h.page];
  await assert.rejects(createPrivateBrowserIngress(h.options), safeError);
  assert.equal(h.closes, 1); assert.equal(h.sessionCalls, 0);
  const failed = harness(); failed.cdp.send = async () => { throw new Error("PRIVATE_SETUP_DETAILS"); };
  await assert.rejects(createPrivateBrowserIngress(failed.options), safeError);
  assert.equal(failed.closes, 1); assert.equal(failed.sessionCalls, 1);
});
test("close failure is generic, not retried, and never detaches before confirmed context shutdown", async () => {
  const h = harness();
  h.context.close = async () => { throw new Error("PRIVATE_SHUTDOWN_DETAILS"); };
  const ingress = await createPrivateBrowserIngress(h.options);
  await assert.rejects(ingress.close(), safeError);
  await assert.rejects(ingress.close(), safeError);
  assert.equal(h.calls.some((call) => call.method === "detach"), false);
  assert.throws(ingress.assertHealthy, safeError);
});
test("session detach failure never exposes raw details", async () => {
  const h = harness(); h.cdp.detach = async () => { throw new Error("PRIVATE_SESSION_DETAILS"); };
  const ingress = await createPrivateBrowserIngress(h.options);
  await assert.rejects(ingress.close(), safeError);
  assert.equal(h.closes, 1); assert.throws(ingress.assertHealthy, safeError);
});

test("SDK-closed CDP session is not detached again after confirmed context shutdown", async () => {
  const h = harness();
  h.context.close = async () => { h.cdp.emit("close"); h.context.emit("close"); };
  h.cdp.detach = async () => { assert.fail("already disposed session must not detach again"); };
  const ingress = await createPrivateBrowserIngress(h.options);
  await ingress.close(); await ingress.close();
  assert.equal(ingress.summary().failed, false);
  assert.equal(h.cdp.listenerCount("close"), 0);
});
test("CDP close event alone does not confirm context shutdown or permit detach", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness();
  h.context.close = async () => { h.cdp.emit("close"); };
  const ingress = await createPrivateBrowserIngress(h.options);
  const refusal = assert.rejects(ingress.close(), safeError);
  await settle(); t.mock.timers.tick(5_000); await refusal;
  assert.equal(h.calls.some(call => call.method === "detach"), false);
});
test("context/session close events do not mask a rejected context close call", async () => {
  const h = harness();
  h.context.close = async () => { h.cdp.emit("close"); h.context.emit("close"); throw new Error("PRIVATE_CLOSE_FAILURE"); };
  const ingress = await createPrivateBrowserIngress(h.options);
  await assert.rejects(ingress.close(), safeError);
  assert.equal(h.calls.some(call => call.method === "detach"), false);
});
test("unknown detach rejection remains fail-closed even if it emits session close", async () => {
  const h = harness();
  h.cdp.detach = async () => { h.cdp.emit("close"); throw new Error("PRIVATE_UNKNOWN_DETACH"); };
  const ingress = await createPrivateBrowserIngress(h.options);
  await assert.rejects(ingress.close(), safeError);
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((accept, refuse) => { resolve = accept; reject = refuse; });
  return { promise, resolve, reject };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("timed-out context factory closes its late result once without starting CDP/token work", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const factory = deferred();
  const h = harness();
  let factoryCalls = 0;
  h.options.createContext = () => { factoryCalls++; return factory.promise; };
  const refusal = assert.rejects(createPrivateBrowserIngress(h.options), safeError);
  await settle(); t.mock.timers.tick(5_000); await refusal;
  assert.equal(h.closes, 0);
  factory.resolve(h.context); await settle();
  assert.equal(factoryCalls, 1); assert.equal(h.closes, 1);
  assert.equal(h.sessionCalls, 0); assert.equal(h.tokenCalls, 0);
  assert.deepEqual(h.calls, []);
});
test("late context cleanup rejection is observed, sanitized and never retried", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const factory = deferred();
  const h = harness({ createContext: () => factory.promise });
  let closes = 0;
  h.context.close = () => { closes++; return Promise.reject(new Error("PRIVATE_LATE_CONTEXT_DETAILS")); };
  const refusal = assert.rejects(createPrivateBrowserIngress(h.options), safeError);
  await settle(); t.mock.timers.tick(5_000); await refusal;
  factory.resolve(h.context); await settle(); await settle();
  assert.equal(closes, 1); assert.equal(h.sessionCalls, 0); assert.equal(h.tokenCalls, 0);
});
test("late factory rejection after timeout stays observed without retry or raw error", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const factory = deferred();
  const h = harness({ createContext: () => factory.promise });
  const refusal = assert.rejects(createPrivateBrowserIngress(h.options), safeError);
  await settle(); t.mock.timers.tick(5_000); await refusal;
  factory.reject(new Error("PRIVATE_LATE_FACTORY_DETAILS")); await settle(); await settle();
  assert.equal(h.closes, 0); assert.equal(h.sessionCalls, 0); assert.equal(h.tokenCalls, 0);
});
test("late context shutdown has a bounded wait and is never retried after timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const factory = deferred();
  const shutdown = deferred();
  const h = harness({ createContext: () => factory.promise });
  let closes = 0;
  h.context.close = () => { closes++; return shutdown.promise; };
  const refusal = assert.rejects(createPrivateBrowserIngress(h.options), safeError);
  await settle(); t.mock.timers.tick(5_000); await refusal;
  factory.resolve(h.context); await settle();
  t.mock.timers.tick(5_000); await settle();
  shutdown.reject(new Error("PRIVATE_LATE_SHUTDOWN_DETAILS")); await settle();
  assert.equal(closes, 1); assert.equal(h.sessionCalls, 0); assert.equal(h.tokenCalls, 0);
});
test("timed-out CDP factory detaches its late result only after context shutdown", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const factory = deferred();
  let factoryCalls = 0;
  const h = harness({ createCDPSession: () => { factoryCalls++; return factory.promise; } });
  const refusal = assert.rejects(createPrivateBrowserIngress(h.options), safeError);
  await settle(); t.mock.timers.tick(5_000); await refusal;
  assert.equal(h.closes, 1);
  h.cdp.detach = async () => { assert.equal(h.closes, 1); h.calls.push({ method: "detach" }); };
  factory.resolve(h.cdp); await settle();
  assert.equal(factoryCalls, 1); assert.equal(h.tokenCalls, 0);
  assert.deepEqual(h.calls.map((call) => call.method), ["newContext", "detach"]);
});
test("late CDP disposal waits for real context shutdown even after its bounded wait expires", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const factory = deferred();
  const shutdown = deferred();
  const h = harness({ createCDPSession: () => factory.promise });
  const originalClose = h.context.close;
  h.context.close = () => { void originalClose(); return shutdown.promise; };
  const refusal = assert.rejects(createPrivateBrowserIngress(h.options), safeError);
  await settle(); t.mock.timers.tick(5_000); await settle();
  assert.equal(h.closes, 1);
  factory.resolve(h.cdp); await settle();
  assert.equal(h.calls.some((call) => call.method === "detach"), false);
  t.mock.timers.tick(5_000); await refusal; await settle();
  assert.equal(h.calls.some((call) => call.method === "detach"), false);
  shutdown.resolve(); await settle();
  assert.equal(h.closes, 1); assert.equal(h.tokenCalls, 0);
  assert.deepEqual(h.calls.map((call) => call.method), ["newContext", "detach"]);
});
test("late CDP result never detaches when context shutdown failed and never retries close", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const factory = deferred();
  const h = harness({ createCDPSession: () => factory.promise });
  let closes = 0;
  h.context.close = () => { closes++; return Promise.reject(new Error("PRIVATE_CONTEXT_SHUTDOWN_DETAILS")); };
  const refusal = assert.rejects(createPrivateBrowserIngress(h.options), safeError);
  await settle(); t.mock.timers.tick(5_000); await refusal;
  factory.resolve(h.cdp); await settle(); await settle();
  assert.equal(closes, 1); assert.equal(h.tokenCalls, 0);
  assert.deepEqual(h.calls.map((call) => call.method), ["newContext"]);
});
test("late CDP detach failure stays observed without retry or raw error", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const factory = deferred();
  const h = harness({ createCDPSession: () => factory.promise });
  let detaches = 0;
  h.cdp.detach = () => { detaches++; return Promise.reject(new Error("PRIVATE_LATE_SESSION_DETAILS")); };
  const refusal = assert.rejects(createPrivateBrowserIngress(h.options), safeError);
  await settle(); t.mock.timers.tick(5_000); await refusal;
  factory.resolve(h.cdp); await settle(); await settle();
  assert.equal(h.closes, 1); assert.equal(detaches, 1); assert.equal(h.tokenCalls, 0);
});

test("OPT-IN real Chromium context/CDP shutdown lifecycle; no navigation or credentials", {
  skip: process.env.RUN_CLUB_LOCAL_LIFECYCLE_PROBE !== "true", timeout: 30_000,
}, async () => {
  const { chromium } = await import("playwright");
  let browser;
  let context;
  let session;
  let detached = 0;
  let sessionClosed = false;
  let contextClosed = false;
  try {
    browser = await chromium.launch({ headless: true });
    const ingress = await createPrivateBrowserIngress({ ...harness().options, now: Date.now,
      keylessTokenProvider: async () => { assert.fail("no credential retrieval in lifecycle probe"); },
      createContext: async (options) => {
        context = await browser.newContext(options);
        context.on("close", () => { contextClosed = true; });
        return context;
      },
      createCDPSession: async (page) => {
        session = await context.newCDPSession(page);
        session.on("close", () => { sessionClosed = true; });
        const detach = session.detach.bind(session);
        session.detach = async () => { detached++; return detach(); };
        return session;
      },
    });
    assert.equal(ingress.page.url(), "about:blank");
    await ingress.close(); await ingress.close();
    assert.equal(contextClosed, true); assert.equal(sessionClosed, true);
    assert.equal(detached, 0); assert.equal(ingress.summary().failed, false);
    // Observe the real installed SDK refusal without logging its raw message.
    await assert.rejects(session.detach());
    assert.equal(detached, 1);
  } finally { await browser?.close(); }
});

test("OPT-IN raw Chromium loopback redirect semantics; NOT hosted acceptance", {
  skip: process.env.RUN_CLUB_LOCAL_REDIRECT_PROBE !== "true", timeout: 30_000,
}, async () => {
  // Production helper has no localhost override; the separate raw-CDP probe
  // observes the installed engine using a public NON_JWT marker only.
  const { createServer } = await import("node:http");
  const { chromium } = await import("playwright");
  const marker = "PUBLIC_NON_JWT_CDP_PROTOCOL_MARKER";
  const observations = [];
  const server = createServer((request, response) => {
    observations.push({ host: request.headers.host, path: request.url,
      marker: request.headers["x-accqui-cdp-probe"], cookie: request.headers.cookie });
    if (request.url === "/first") {
      response.writeHead(302, { location: "/second", "set-cookie": "local-probe=native; Path=/; SameSite=Lax" });
    } else if (request.url === "/second") {
      response.writeHead(302, { location: `http://127.0.0.1:${server.address().port}/third` });
    } else {
      response.writeHead(200, { "content-type": "text/plain" });
    }
    response.end("local protocol probe only");
  });
  let browser;
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const port = server.address().port;
    const origin = `http://localhost:${port}`;
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    let hops = 0;
    const errors = [];
    cdp.on("Fetch.requestPaused", (event) => {
      if (new URL(event.request.url).origin !== origin) { errors.push("unexpected origin"); return; }
      hops++;
      const headers = Object.entries(event.request.headers).map(([name, value]) => ({ name, value: String(value) }));
      headers.push({ name: "X-Accqui-CDP-Probe", value: marker });
      void cdp.send("Fetch.continueRequest", { requestId: event.requestId, headers }).catch(() => errors.push("protocol error"));
    });
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: `${origin}/*`, requestStage: "Request" }], handleAuthRequests: false });
    await page.goto(`${origin}/first`, { waitUntil: "domcontentloaded", timeout: 15_000 });
    assert.deepEqual(errors, []); assert.equal(hops, 2);
    const first = observations.find((entry) => entry.path === "/first");
    const second = observations.find((entry) => entry.path === "/second");
    const third = observations.find((entry) => entry.path === "/third");
    assert.equal(first.marker, marker); assert.equal(second.marker, marker);
    assert.equal(second.cookie, "local-probe=native");
    assert.equal(third.host, `127.0.0.1:${port}`); assert.equal(third.marker, undefined); assert.equal(third.cookie, undefined);
    assert.equal(page.url(), `http://127.0.0.1:${port}/third`);
    await assert.rejects(createPrivateBrowserIngress({ ...harness().options, serviceMetadata: { ...metadata, uri: origin } }), safeError);
    await context.close();
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

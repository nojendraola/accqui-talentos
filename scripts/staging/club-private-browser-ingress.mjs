#!/usr/bin/env node
// SOURCE-ONLY scaffolding. CLI is always plan-only; this module never launches a
// browser, obtains credentials, reads files/secrets or makes HTTP/cloud calls.
// A separately approved operator may supply fresh-context/CDP factories and a
// trusted KEYLESS token provider to the explicit bind API. No hosted proof here.
//
// Primary protocol: https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/Fetch.pdl
// Fetch.continueRequest headers are per-request, unlike Playwright route headers.
import { pathToFileURL } from "node:url";

export const WEB_ORIGIN = "https://accqui-club-web-e2e-20261001-872601241637.europe-west2.run.app";
export const SERVICE_NAME = "accqui-club-web-e2e-20261001";
export const TOKEN_TIMEOUT_MAX_MS = 5_000;
const COMMAND_TIMEOUT_MS = 5_000;
const MAX_REQUESTS = 2_000;
const HEADER = "x-serverless-authorization";
const RESOURCE_NAMES = new Set([
  `projects/accqui-rewards-staging/locations/europe-west2/services/${SERVICE_NAME}`,
  `projects/872601241637/locations/europe-west2/services/${SERVICE_NAME}`,
]);

export class PrivateBrowserIngressError extends Error {
  constructor() {
    super("Private browser ingress is unavailable.");
    this.name = "PrivateBrowserIngressError";
    this.code = "private_browser_ingress_unavailable";
  }
}
const refuse = () => { throw new PrivateBrowserIngressError(); };
function object(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) refuse();
  return value;
}
function keys(value, allowed) {
  object(value);
  if (Object.keys(value).some((key) => !allowed.includes(key))) refuse();
}

/**
 * Accept only the explicitly pinned name/uri projection of independently read
 * Cloud Run v2 service metadata. The operator must verify the actual resource,
 * project/region, ready revision and status URL first. This local shape/name check
 * does NOT authenticate metadata, discover a hash or prove that a service exists.
 */
export function validateServiceMetadata(metadata) {
  try {
    keys(metadata, ["name", "uri"]);
    if (!RESOURCE_NAMES.has(metadata.name) || typeof metadata.uri !== "string") refuse();
    const uri = new URL(metadata.uri);
    if (uri.origin !== metadata.uri || uri.protocol !== "https:" || uri.port || uri.username || uri.password
      || uri.search || uri.hash || uri.hostname.includes("---")) refuse();
    const hashOrigin = new RegExp(`^${SERVICE_NAME}-[a-z0-9]{6,32}-nw\\.a\\.run\\.app$`);
    if (metadata.uri !== WEB_ORIGIN && !hashOrigin.test(uri.hostname)) refuse();
    return Object.freeze({ name: metadata.name, audience: metadata.uri });
  } catch { refuse(); }
}

/** Fresh, nonpersistent context only; no global headers or artifact overrides. */
export function privateBrowserConfiguration(overrides = {}) {
  try {
    // Reject presence, even undefined, of HAR/storageState/extraHTTPHeaders,
    // proxy/HTTP auth, ignoreHTTPS errors, tracing/video or other option surfaces.
    keys(overrides, ["viewport"]);
    const viewport = overrides.viewport ?? { width: 390, height: 844 };
    keys(viewport, ["width", "height"]);
    if (![viewport.width, viewport.height].every((size) => Number.isSafeInteger(size) && size >= 280 && size <= 1920)) refuse();
    return Object.freeze({
      contextOptions: Object.freeze({ baseURL: WEB_ORIGIN, serviceWorkers: "block", acceptDownloads: false,
        viewport: Object.freeze({ width: viewport.width, height: viewport.height }) }),
      // These are test-runner use settings, not browser.newContext options.
      testOptions: Object.freeze({ retries: 0, trace: "off", video: "off", screenshot: "off" }),
    });
  } catch { refuse(); }
}

function exactRequest(url) {
  // Check raw spelling too: URL normalisation would hide explicit :443, host
  // casing, backslashes, credentials or lookalikes. No tag/custom domain/port.
  if (typeof url !== "string" || !url.startsWith(`${WEB_ORIGIN}/`) || url.includes("\\")) refuse();
  const parsed = new URL(url);
  if (parsed.origin !== WEB_ORIGIN || parsed.username || parsed.password || parsed.port || parsed.hash) refuse();
}

function checkedToken(token, audience, now) {
  if (typeof token !== "string" || token.length > 16_384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) refuse();
  const [header, payload] = token.split(".").slice(0, 2).map((value) => JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
  const timestamp = now();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || header?.alg !== "RS256"
    || payload?.aud !== audience || !["https://accounts.google.com", "accounts.google.com"].includes(payload?.iss)
    || !Number.isSafeInteger(payload?.exp) || payload.exp <= Math.ceil(timestamp / 1_000) + 30) refuse();
  // Only sanity/binding/expiry checks. The injected keyless provider is trusted;
  // Google's ingress verifies the signature. Never accept a browser-supplied JWT.
  return token;
}

async function bounded(operation, timeout, controller = new AbortController()) {
  let timer;
  let abort;
  try {
    controller.signal.throwIfAborted();
    return await Promise.race([
      Promise.resolve().then(() => operation(controller.signal)),
      new Promise((_, reject) => {
        abort = () => reject(new PrivateBrowserIngressError());
        controller.signal.addEventListener("abort", abort, { once: true });
        timer = setTimeout(() => controller.abort(), timeout);
      }),
    ]);
  } catch { refuse(); }
  finally {
    clearTimeout(timer);
    if (abort) controller.signal.removeEventListener("abort", abort);
  }
}

/** Default returns a pure plan. Binding creates no browser and navigates nowhere. */
export async function createPrivateBrowserIngress(options = {}) {
  try {
    keys(options, ["mode", "serviceMetadata", "keylessTokenProvider", "createContext", "createCDPSession", "configuration", "tokenTimeoutMs", "now"]);
    const mode = options.mode ?? "plan";
    if (!["plan", "bind"].includes(mode)) refuse();
    const configuration = privateBrowserConfiguration(options.configuration);
    const metadata = options.serviceMetadata ? validateServiceMetadata(options.serviceMetadata) : null;
    if (mode === "plan") return Object.freeze({
      schemaVersion: 1, mode, targetOrigin: WEB_ORIGIN, audience: metadata?.audience ?? null, configuration,
      browserLaunched: false, credentialCalls: 0, networkCalls: 0, hostedAcceptance: false,
      requiresIndependentlyVerifiedServiceMetadata: true,
    });
    if (!metadata || typeof options.keylessTokenProvider !== "function" || typeof options.createContext !== "function"
      || typeof options.createCDPSession !== "function") refuse();
    // Playwright protocol/debug output can capture credentials even with trace
    // files disabled. Inspect only nonsecret logging switches, never auth env.
    if (process.env.DEBUG || process.env.PWDEBUG || process.env.PW_TEST_TRACE) refuse();
    const timeout = options.tokenTimeoutMs ?? TOKEN_TIMEOUT_MAX_MS;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > TOKEN_TIMEOUT_MAX_MS) refuse();
    if (options.now !== undefined && typeof options.now !== "function") refuse();
    return await bind({ ...options, configuration, metadata, timeout });
  } catch { refuse(); }
}

async function bind({ createContext, createCDPSession, keylessTokenProvider, configuration, metadata, timeout, now = Date.now }) {
  let context;
  let page;
  let cdp;
  let closed = false;
  let failed = false;
  let closePromise;
  let contextShutdown;
  let contextShutdownConfirmed = false;
  let resolveContextClosed;
  const contextClosed = new Promise((resolve) => { resolveContextClosed = resolve; });
  const contextDidClose = () => resolveContextClosed();
  const sessionStates = new WeakMap();
  const controllers = new Set();
  const pending = new Set();
  const seen = new Set();
  const counts = { continued: 0, blocked: 0, tokenCalls: 0 };
  const send = (method, parameters) => bounded(() => {
    if (method === "Fetch.continueRequest" && (closed || failed)) refuse();
    return cdp.send(method, parameters);
  }, COMMAND_TIMEOUT_MS);

  async function acquire(factory, dispose) {
    // A timeout stops waiting, not the factory itself. Retain a settlement
    // handler so a resource arriving after refusal is disposed exactly once.
    // The losing promise remains observed by bounded's race: late factory or
    // disposal failures cannot surface raw errors/unhandled rejections.
    return bounded(async (signal) => {
      const resource = await factory();
      if (signal.aborted || closed || failed) {
        await dispose(resource);
        refuse();
      }
      return resource;
    }, COMMAND_TIMEOUT_MS);
  }

  function observeSession(session) {
    const state = { closed: false };
    state.listener = () => {
      state.closed = true;
      if (!closed) stop();
    };
    session.on("close", state.listener);
    sessionStates.set(session, state);
    return session;
  }
  async function releaseSession(session) {
    if (!contextShutdownConfirmed) refuse();
    const state = sessionStates.get(session);
    if (!state) refuse();
    // Installed Playwright emits CDPSession 'close' when Chromium disposes its
    // target; context.close() then awaits BrowserContext 'close'. Skip a second
    // detach only with BOTH lifecycle proofs, never by matching raw errors.
    if (!state.closed) await bounded(() => session.detach(), COMMAND_TIMEOUT_MS);
    session.off("close", state.listener);
  }

  async function close() {
    if (closePromise) return closePromise;
    closed = true;
    for (const controller of controllers) controller.abort();
    closePromise = (async () => {
      // Never disable interception/detach first: a pending command has an unknown
      // outcome. Stop the context before releasing its session. No retry.
      try {
        if (context) {
          // Retain actual shutdown completion, separately from its wait timeout.
          // A late CDP session must never detach before shutdown is confirmed.
          // isClosed() becomes true at 'closing' in this SDK, so it is NOT a
          // shutdown proof. Require the close event and fulfilled close call.
          contextShutdown = Promise.resolve().then(() => Promise.all([context.close(), contextClosed]))
            .then(() => { contextShutdownConfirmed = true; });
          await bounded(() => contextShutdown, COMMAND_TIMEOUT_MS);
        }
        // If context shutdown fails, retain the interception session rather
        // than releasing paused requests. Cleanup errors are also sanitized.
        if (cdp) await releaseSession(cdp);
        if (cdp) cdp.off("Fetch.requestPaused", paused);
        context?.off("close", contextDidClose);
        context?.off("page", unexpectedTarget);
        context?.off("serviceworker", unexpectedTarget);
        page?.off("worker", unexpectedTarget);
      } catch { failed = true; refuse(); }
    })();
    // Event-driven shutdown must not emit an unhandled raw SDK error.
    closePromise.catch(() => {});
    return closePromise;
  }
  function stop() {
    failed = true;
    void close().catch(() => {});
  }
  const unexpectedTarget = () => stop(); // One instrumented page only; no popup/worker bypass.

  async function handle(event) {
    let requestId;
    let attemptedContinue = false;
    let controller;
    try {
      if (closed || failed) refuse();
      requestId = event?.requestId;
      if (typeof requestId !== "string" || !requestId || requestId.length > 256 || /[\r\n]/.test(requestId)) refuse();
      if (seen.has(requestId) || seen.size >= MAX_REQUESTS) {
        requestId = undefined; // Never dispatch a second command for the same ID.
        refuse();
      }
      seen.add(requestId);
      if (event.responseStatusCode !== undefined || event.responseErrorReason !== undefined) refuse();
      exactRequest(event.request?.url);
      const original = object(event.request?.headers);
      const entries = Object.entries(original);
      if (entries.length > 200 || entries.some(([name, value]) => !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)
        || typeof value !== "string" || /[\r\n]/.test(value) || name.toLowerCase() === HEADER)) refuse();
      const headers = entries.map(([name, value]) => ({ name, value })); // Snapshot before any await.
      controller = new AbortController(); controllers.add(controller);
      counts.tokenCalls++;
      const token = checkedToken(await bounded((signal) => keylessTokenProvider(metadata.audience, { signal }), timeout, controller), metadata.audience, now);
      controller.signal.throwIfAborted();
      if (closed || failed) refuse();
      headers.push({ name: "X-Serverless-Authorization", value: `Bearer ${token}` });
      attemptedContinue = true;
      // No URL/method/body overrides, no response interception/fulfilment,
      // no automatic HTTP/auth retry. CDP scopes this header to this requestId.
      await send("Fetch.continueRequest", { requestId, headers });
      counts.continued++;
    } catch {
      failed = true;
      counts.blocked++;
      // A rejected continuation could already have sent the request: do not
      // replay it or send a second disposition for an unknown outcome.
      if (requestId && !attemptedContinue && !closed) {
        try { await send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }); }
        catch { /* Context close is the fail-closed backstop; no retry. */ }
      }
      stop();
    } finally { if (controller) controllers.delete(controller); }
  }
  function paused(event) {
    const task = handle(event).catch(() => stop());
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }

  try {
    // The factory must be browser.newContext, never a reused/persistent context.
    // It is injected so Node contract tests perform no browser or credential I/O.
    context = await acquire(async () => {
      const created = await createContext(configuration.contextOptions);
      created.on("close", contextDidClose);
      return created;
    }, (lateContext) => bounded(async () => {
      await Promise.all([lateContext.close(), contextClosed]);
      lateContext.off("close", contextDidClose);
    }, COMMAND_TIMEOUT_MS));
    if (!context || typeof context.pages !== "function" || context.pages().length !== 0) refuse();
    page = await bounded(() => context.newPage(), COMMAND_TIMEOUT_MS);
    context.on("page", unexpectedTarget);
    context.on("serviceworker", unexpectedTarget);
    page.on("worker", unexpectedTarget);
    cdp = await acquire(async () => observeSession(await createCDPSession(page)), async (lateSession) => {
      await close().catch(() => {});
      // Even if the bounded close wait expired, wait for the real shutdown.
      // Failed/unknown shutdown retains the session; no detach or close retry.
      if (!contextShutdown) return;
      try { await contextShutdown; } catch { return; }
      await releaseSession(lateSession);
    });
    cdp.on("Fetch.requestPaused", paused);
    await send("Fetch.enable", { patterns: [{ urlPattern: `${WEB_ORIGIN}/*`, requestStage: "Request" }], handleAuthRequests: false });
    if (failed || closed) refuse();
    return Object.freeze({
      page,
      close,
      assertHealthy() { if (failed || closed) refuse(); },
      summary() { return Object.freeze({ ...counts, failed, closed, hostedAcceptance: false }); },
      // Await already observed event work; never navigates/retries/returns IDs,
      // URLs, headers, bodies or credentials to logs/test artifacts.
      async drain() { await Promise.all([...pending]); },
    });
  } catch {
    await close().catch(() => {});
    refuse();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // No execute switch, metadata/file/env token input or browser launch path.
  if (process.argv.slice(2).some((argument) => argument !== "--plan")) {
    process.stderr.write("Private browser ingress is unavailable.\n");
    process.exitCode = 1;
  } else {
    await createPrivateBrowserIngress();
    process.stdout.write(JSON.stringify({ event: "club_private_browser_ingress_plan", schemaVersion: 1,
      mode: "plan", hostedAcceptance: false, browserLaunched: false, credentialCalls: 0, networkCalls: 0,
      requiresIndependentlyVerifiedServiceMetadata: true }) + "\n");
  }
}

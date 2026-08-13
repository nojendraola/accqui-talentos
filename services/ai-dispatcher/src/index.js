// accqui-ai-dispatcher — a courier, and nothing else.
//
// ── WHY THIS EXISTS ────────────────────────────────────────────────────────
// Netlify cannot obtain a Google identity, and both ways of giving it one are
// refused: a downloadable service-account key, or a public AI worker. So the
// direction is inverted. This runs on Cloud Run, where a native identity is
// free, and ASKS Accqui for work rather than being pushed it.
//
// ── WHAT IT DELIBERATELY CANNOT DO ─────────────────────────────────────────
// It has no Supabase client, no database credential and no Vertex client. It
// cannot read evidence, interpret a model response, or decide anything about a
// property. It reads one secret, calls one Accqui endpoint, and posts the
// resulting envelopes to one private worker. Every authorisation decision was
// already made inside Accqui before the envelope was handed over.
//
// ── AND WHY IT NEVER RETRIES A DELIVERED RUN ───────────────────────────────
// Once the worker answers 202 the model may already have been called and
// billed. Reporting that as a failure would let Accqui requeue it and buy the
// same answer twice. Only a definite pre-accept failure is reported.

import { createServer } from "node:http";
import process from "node:process";
import { GoogleAuth } from "google-auth-library";
import { SecretManagerServiceClient } from "@google-cloud/secret-manager";

const PORT = Number(process.env.PORT ?? 8080);
const ACCQUI_BASE = process.env.ACCQUI_BASE_URL ?? "";
const WORKER_URL = process.env.AI_WORKER_URL ?? "";
const SECRET_NAME = process.env.DISPATCH_SECRET_NAME ?? "";
const BATCH = Number(process.env.DISPATCH_BATCH ?? 3);

/**
 * Structured log. NEVER the pull secret, a callback token, a signed URL, media
 * bytes, an address or a user identity — the envelope carries several of those
 * and none of them are diagnostic.
 */
const log = (fields) =>
  console.log(JSON.stringify({ svc: "ai-dispatcher", ...fields }));

const secrets = new SecretManagerServiceClient();
const auth = new GoogleAuth();
let cachedSecret = null;

/** Read once per instance. Cloud Run recycles instances often enough. */
async function pullSecret() {
  if (cachedSecret) return cachedSecret;
  const [version] = await secrets.accessSecretVersion({ name: SECRET_NAME });
  cachedSecret = version.payload.data.toString("utf8").trim();
  return cachedSecret;
}

/** A Google-signed identity token for the private worker. No key involved. */
async function workerIdToken() {
  const client = await auth.getIdTokenClient(WORKER_URL);
  const headers = await client.getRequestHeaders();
  return headers.Authorization ?? headers.authorization;
}

async function reportNeverSent(secret, runId) {
  try {
    await fetch(`${ACCQUI_BASE}/api/internal/property-ai-dispatch/failure`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-accqui-dispatch-secret": secret },
      body: JSON.stringify({ runId, failureClass: "NEVER_SENT" }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // Best effort. If this fails the run is left RUNNING and the reaper handles
    // it — conservatively, as an unknown outcome. Losing a requeue is safe;
    // guessing that a run was never sent would not be.
  }
}

async function tick() {
  const startedAt = Date.now();
  const secret = await pullSecret();

  const res = await fetch(`${ACCQUI_BASE}/api/internal/property-ai-dispatch/pull`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-accqui-dispatch-secret": secret },
    body: JSON.stringify({ limit: BATCH }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    // MEASURED: this mattered. A pull that 404s and an empty queue both used to
    // return {pulled:0,dispatched:0} with HTTP 200, so a completely broken
    // pipeline reported success on every scheduler tick — the failure mode that
    // hides for weeks. A pull failure is now an error the scheduler can see.
    log({ event: "pull_failed", status: res.status });
    const err = new Error(`pull failed: ${res.status}`);
    err.pullStatus = res.status;
    throw err;
  }

  const { envelopes } = await res.json();
  if (!Array.isArray(envelopes) || envelopes.length === 0) {
    // A genuinely empty queue. Distinct from a pull failure above.
    return { ok: true, pulled: 0, dispatched: 0 };
  }

  const authorization = await workerIdToken();
  let dispatched = 0;

  for (const envelope of envelopes) {
    const runId = envelope?.runId;
    try {
      const wr = await fetch(`${WORKER_URL}/process`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization },
        body: JSON.stringify(envelope),
        signal: AbortSignal.timeout(30_000),
      });
      if (wr.status === 202) {
        dispatched++;
        log({ event: "dispatched", runId, status: 202 });
      } else {
        // A non-202 means the worker did NOT accept it. Safe to requeue: no
        // model call can have happened.
        log({ event: "worker_refused", runId, status: wr.status });
        await reportNeverSent(secret, runId);
      }
    } catch {
      // A transport error before any response is also a definite non-delivery.
      log({ event: "worker_unreachable", runId });
      await reportNeverSent(secret, runId);
    }
  }

  log({ event: "tick", pulled: envelopes.length, dispatched, ms: Date.now() - startedAt });
  return { ok: true, pulled: envelopes.length, dispatched };
}

const server = createServer((req, res) => {
  void (async () => {
    if (req.method === "GET" && req.url === "/health") {
      // Touches nothing: no secret read, no Accqui call, no worker call. A
      // health check that depends on its dependencies reports the wrong thing.
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, svc: "ai-dispatcher" }));
      return;
    }
    if (req.method !== "POST" || req.url !== "/tick") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }
    try {
      const result = await tick();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (e) {
      log({ event: "tick_error", message: String(e?.message ?? "").slice(0, 120) });
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "tick failed", pullStatus: e?.pullStatus ?? null }));
    }
  })();
});

server.listen(PORT, () => log({ event: "listening", port: PORT }));

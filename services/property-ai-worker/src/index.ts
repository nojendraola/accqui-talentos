// accqui-property-ai — the private Cloud Run AI worker.
//
// ── WHAT IT IS ─────────────────────────────────────────────────────────────
// One narrow job: fetch the exact analysis derivatives Accqui handed it, verify
// they are the bytes Accqui selected, ask Vertex Gemini about them under NATIVE
// Application Default Credentials, and post a metadata-only result back.
//
// ── WHAT IT DELIBERATELY CANNOT DO ─────────────────────────────────────────
// It holds no Supabase service-role key, no database password, no CRON_SECRET
// and no session token. It cannot query a property, an occupancy, a room, a
// finding or an RLS state, because it has nothing to query them with — every
// authorization decision was made before dispatch. It cannot list a bucket: it
// receives short-lived, object-specific signed reads and nothing else. It has no
// disk state and keeps no renter bytes after a request ends.
//
// Its Google credential is the Cloud Run runtime service account. There is no
// key to leak because there is no key.

// Explicit, because this module also declares a `processRun` handler and an
// ambient `process` is too easy to shadow. Measured: an earlier version named
// that handler `process`, which shadowed the global and crashed the container on
// boot with "Cannot read properties of undefined (reading 'PORT')".
import process from "node:process";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createGeminiProvider } from "@/lib/property/ai/providers/gemini";
import { handleRun, type WorkerDeps } from "./handler";
import { GEMINI_MODEL, GEMINI_MODEL_VERSION } from "@/lib/property/ai/providers/gemini-contract";
import { validateProviderOutput } from "@/lib/property/ai/safety";
import {
  AI_WORKER_CONTRACT_VERSION,
  AI_WORKER_VERSION,
  isAllowedDownloadUrl,
  WorkerRequestV1,
  type WorkerCallback,
  type WorkerRequest,
} from "@/lib/property/ai/worker-contract";
import type { AiMediaInput, RoomAnalysisContext } from "@/lib/property/ai/types";

const PORT = Number(process.env.PORT ?? 8080);
const PROJECT = process.env.VERTEX_PROJECT ?? "";
/** Comma-separated. The Supabase Storage host, and nothing else. */
const ALLOWED_DOWNLOAD_HOSTS = (process.env.ALLOWED_DOWNLOAD_HOSTS ?? "")
  .split(",").map((h) => h.trim()).filter(Boolean);
const ALLOWED_CALLBACK_HOSTS = (process.env.ALLOWED_CALLBACK_HOSTS ?? "")
  .split(",").map((h) => h.trim()).filter(Boolean);

const DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024;
const CALLBACK_ATTEMPTS = 3;

/**
 * Structured log. NEVER media bytes, base64, signed URLs, the callback token,
 * an Authorization header, an address or the model's returned text.
 */
function log(fields: Record<string, string | number | boolean | null>): void {
  console.log(JSON.stringify({ svc: "property-ai-worker", ...fields }));
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(payload);
}

async function readBody(req: IncomingMessage, limit = 256 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error("request body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Fetch one medium and prove it is the one that was selected.
 *
 * The SHA-256 check is not ceremony: a derivative regenerated between dispatch
 * and download would otherwise be analysed under the previous run's identity,
 * and the resulting observation would cite evidence the model never saw.
 */
async function download(item: WorkerRequest["media"][number]): Promise<Buffer> {
  if (!isAllowedDownloadUrl(item.downloadUrl, ALLOWED_DOWNLOAD_HOSTS)) {
    throw Object.assign(new Error("download host not allowed"), { code: "SSRF_REFUSED" });
  }
  const res = await fetch(item.downloadUrl, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    redirect: "error", // a redirect could leave the allowlist
  });
  if (!res.ok) {
    throw Object.assign(new Error(`download ${res.status}`), { code: "MEDIA_UNREADABLE" });
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.byteLength > MAX_DOWNLOAD_BYTES) {
    throw Object.assign(new Error("object too large"), { code: "CONTEXT_TOO_LARGE" });
  }
  if (bytes.byteLength !== item.expectedSizeBytes) {
    throw Object.assign(new Error("size mismatch"), { code: "INPUT_CHANGED" });
  }
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== item.expectedSha256) {
    throw Object.assign(new Error("sha mismatch"), { code: "INPUT_CHANGED" });
  }
  return bytes;
}

/** Post the result back, retrying only because a callback costs no model spend. */
async function postCallback(
  url: string,
  token: string,
  body: WorkerCallback,
): Promise<boolean> {
  if (!isAllowedDownloadUrl(url, ALLOWED_CALLBACK_HOSTS)) {
    log({ event: "callback_host_refused", runId: body.runId });
    return false;
  }
  for (let attempt = 1; attempt <= CALLBACK_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // Run-scoped. Never logged.
          "x-accqui-ai-callback-token": token,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      // A 4xx is a verdict, not a hiccup — retrying an identical rejected
      // callback just repeats the rejection.
      if (res.ok) return true;
      if (res.status >= 400 && res.status < 500) {
        log({ event: "callback_rejected", runId: body.runId, status: res.status });
        return false;
      }
      log({ event: "callback_retry", runId: body.runId, status: res.status, attempt });
    } catch {
      log({ event: "callback_error", runId: body.runId, attempt });
    }
    if (attempt < CALLBACK_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  return false;
}

/**
 * Wire the REAL implementations into the tested handler.
 *
 * The decision-making lives in handler.ts so it can be proven without a
 * network; this function is only the seam where fetch, the Gemini provider and
 * the callback POST get plugged in. Keeping it this thin is what makes the unit
 * suite a statement about production rather than about a parallel copy.
 */
async function processRun(request: WorkerRequest): Promise<void> {
  const startedAt = Date.now();
  const provider = createGeminiProvider({ project: PROJECT });

  const deps: WorkerDeps = {
    allowedDownloadHosts: ALLOWED_DOWNLOAD_HOSTS,
    allowedCallbackHosts: ALLOWED_CALLBACK_HOSTS,
    log,
    async fetchBytes(url) {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        redirect: "error", // a redirect could leave the allowlist
      });
      return {
        ok: res.ok,
        status: res.status,
        bytes: Buffer.from(await res.arrayBuffer()),
      };
    },
    analyze: (context, loaded) =>
      provider.analyzeRoom(context, { loadMedia: async (item) => loaded.get(item.ref) ?? null }),
    async sendCallback(url, token, body) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            // Run-scoped. Never logged.
            "x-accqui-ai-callback-token": token,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20_000),
        });
        return res.status;
      } catch {
        return null;
      }
    },
  };

  const result = await handleRun(
    request,
    { model: GEMINI_MODEL, modelVersion: GEMINI_MODEL_VERSION },
    deps,
    (raw, refs) => validateProviderOutput(raw, refs) as never,
  );

  log({
    event: "run_finished", runId: request.runId, outcome: result.outcome,
    errorCode: result.errorCode ?? null, observations: result.observations,
    callbackDelivered: result.callback.delivered, callbackAttempts: result.callback.attempts,
    modelCalls: result.modelCalls, ms: Date.now() - startedAt,
  });
}

const server = createServer((req, res) => {
  void (async () => {
    // Health touches NOTHING: no Vertex, no download, no Supabase. It must stay
    // answerable when every dependency is broken, or it reports the wrong thing.
    if (req.method === "GET" && req.url === "/health") {
      json(res, 200, {
        ok: true,
        worker: AI_WORKER_VERSION,
        contract: AI_WORKER_CONTRACT_VERSION,
        model: GEMINI_MODEL,
      });
      return;
    }

    if (req.method !== "POST" || req.url !== "/process") {
      json(res, 404, { error: "not found" });
      return;
    }

    let request: WorkerRequest;
    try {
      request = WorkerRequestV1.parse(JSON.parse(await readBody(req)));
    } catch {
      // Deliberately terse: an attacker learns nothing about the schema.
      json(res, 400, { error: "invalid request" });
      return;
    }

    // ── ANSWER FIRST, WORK AFTER ──
    // Accepting synchronously and processing in the background keeps the caller
    // off a multi-second Gemini call. Cloud Run needs CPU ALWAYS ALLOCATED for
    // this to work — measured on the media processor, where default throttling
    // froze background work and the job silently produced nothing.
    json(res, 202, { accepted: true, runId: request.runId });

    try {
      await processRun(request);
    } catch (e) {
      log({ event: "unhandled", runId: request.runId, message: (e as Error).message.slice(0, 120) });
    }
  })();
});

server.listen(PORT, () => log({ event: "listening", port: PORT, worker: AI_WORKER_VERSION }));

// Accqui media processor — deterministic video derivatives.
//
// ── WHAT THIS SERVICE IS AND IS NOT ───────────────────────────────────────
// It is CPU. It receives an already-authorised task: one signed link to read an
// original, two signed capabilities to write predetermined derivative keys, and
// a job-scoped callback token. It runs ffprobe and FFmpeg, uploads two files,
// and reports metadata.
//
// It is NOT an authority. It never decides who may see evidence, never touches
// room privacy or occupancy, never holds a Supabase key, and never learns whose
// property this is — the payload carries no address, no name and no coordinates.
// If this service were fully compromised, the attacker would hold two
// short-lived write capabilities for two object keys they were already given.
//
// The original is READ-ONLY. Every output goes to its own key.

import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import {
  ERROR_CODES,
  MEDIA_PROCESSING_CONTRACT_VERSION,
  parseProcessRequest,
  sanitize,
} from "./validate.js";
import {
  contradictsExpected,
  fileSize,
  makeAnalysisVideo,
  makePoster,
  probe,
  readFileBuffer,
  sha256File,
  toolVersions,
} from "./media.js";

export const WORKER_VERSION = "media-processor/1.0.0";
const MAX_INPUT_BYTES = 100 * 1024 * 1024;
const PORT = Number(process.env.PORT ?? 8080);

/**
 * Structured log. Deliberately narrow: ids, phase, timings, sizes, error code.
 * Never a URL, never a token, never anything about the property or the renter.
 */
function log(fields) {
  const safe = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    if (/url|token|secret|key|authorization/i.test(k)) continue;
    safe[k] = typeof v === "string" ? sanitize(v) : v;
  }
  process.stdout.write(JSON.stringify({ severity: "INFO", ...safe }) + "\n");
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    // The payload is metadata only — bytes travel by signed URL, never through
    // this request.
    if (total > 64 * 1024) throw new Error("payload too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function downloadTo(url, destPath) {
  const res = await fetch(url, { redirect: "error" });
  if (!res.ok || !res.body) {
    const e = new Error(`input download status ${res.status}`);
    e.code = ERROR_CODES.INPUT_DOWNLOAD_FAILED;
    throw e;
  }
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared && declared > MAX_INPUT_BYTES) {
    const e = new Error("input exceeds maximum size");
    e.code = ERROR_CODES.INPUT_INVALID;
    throw e;
  }
  await pipeline(Readable.fromWeb(res.body), createWriteStream(destPath));
  const actual = await fileSize(destPath);
  if (actual > MAX_INPUT_BYTES) {
    const e = new Error("input exceeds maximum size");
    e.code = ERROR_CODES.INPUT_INVALID;
    throw e;
  }
  return actual;
}

/**
 * PUT a derivative to its predetermined signed destination.
 *
 * No `x-upsert` header. It was measured against the live bucket and has NO
 * effect on a signed-upload token — whether a retried job may rewrite its own
 * output is decided when the dispatcher MINTS the capability, not by anything
 * this service asks for. That is the right place for it: this worker cannot
 * widen what it was handed, and it never receives a capability for an original.
 */
async function uploadDerivative(upload, path) {
  const body = await readFileBuffer(path);
  const res = await fetch(upload.url, {
    method: "PUT",
    redirect: "error",
    headers: { "content-type": upload.contentType },
    body,
  });
  if (!res.ok) {
    const e = new Error(`derivative upload status ${res.status}`);
    e.code = ERROR_CODES.OUTPUT_UPLOAD_FAILED;
    throw e;
  }
}

async function postCallback(request, payload) {
  const res = await fetch(request.callbackUrl, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      // Job-scoped, single-purpose. Deliberately NOT the Google identity and
      // deliberately not any shared internal secret.
      "x-accqui-callback-token": request.callbackToken,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const e = new Error(`callback status ${res.status}`);
    e.code = ERROR_CODES.CALLBACK_FAILED;
    throw e;
  }
}

async function handleProcess(req, res) {
  const started = Date.now();
  let request;
  try {
    request = parseProcessRequest(await readBody(req));
  } catch (e) {
    log({ stage: "validate", error_code: e.code ?? ERROR_CODES.BAD_REQUEST, message: e.message });
    return json(res, e.code === ERROR_CODES.CONTRACT_MISMATCH ? 409 : 400, {
      status: "REJECTED",
      errorCode: e.code ?? ERROR_CODES.BAD_REQUEST,
    });
  }

  // Accept fast; FFmpeg runs after the response so the dispatcher never holds a
  // request open for a transcode.
  json(res, 202, {
    status: "ACCEPTED",
    jobId: request.jobId,
    workerRequestId: `${WORKER_VERSION}:${started}`,
    processingContractVersion: MEDIA_PROCESSING_CONTRACT_VERSION,
  });

  processJob(request, started).catch((e) => {
    log({ stage: "unhandled", job_id: request.jobId, error_code: e?.code ?? "UNKNOWN", message: e?.message });
  });
}

async function processJob(request, started) {
  // Job-specific temp dir, removed in `finally` — renter video must not outlive
  // the request that was authorised to process it.
  const dir = await mkdtemp(join(tmpdir(), `accqui-${request.jobId}-`));
  const inputPath = join(dir, "input");
  const posterPath = join(dir, "poster.webp");
  const analysisPath = join(dir, "analysis.mp4");
  const timings = {};
  const tools = await toolVersions();

  try {
    let t = Date.now();
    const inputBytes = await downloadTo(request.inputUrl, inputPath);
    timings.download_ms = Date.now() - t;

    t = Date.now();
    const original = await probe(inputPath);
    timings.ffprobe_ms = Date.now() - t;

    // Streaming WebM carries no container duration — ffprobe reports 0, exactly
    // as the Netlify probe found. The committed record already holds a duration
    // recovered by cluster scan, so that is the reference rather than a guess.
    const effectiveDurationMs = original.durationMs > 0
      ? original.durationMs
      : Number(request.expected.durationMs ?? 0);

    const contradiction = contradictsExpected(original, request.expected);
    if (contradiction) {
      const e = new Error(contradiction);
      e.code = ERROR_CODES.INPUT_INVALID;
      throw e;
    }

    t = Date.now();
    await makePoster(inputPath, posterPath, effectiveDurationMs);
    timings.poster_ms = Date.now() - t;

    t = Date.now();
    await makeAnalysisVideo(inputPath, analysisPath);
    timings.transcode_ms = Date.now() - t;

    // Verify our own output before claiming success.
    const analysis = await probe(analysisPath);
    if (analysis.hasAudio) {
      const e = new Error("analysis derivative unexpectedly contains audio");
      e.code = ERROR_CODES.TRANSCODE_FAILED;
      throw e;
    }
    if (analysis.container !== "mp4" || analysis.videoCodec !== "h264") {
      const e = new Error(`analysis derivative is ${analysis.container}/${analysis.videoCodec}`);
      e.code = ERROR_CODES.TRANSCODE_FAILED;
      throw e;
    }
    // The derivative must cover substantively the same footage. Checked against
    // the effective duration, with tolerance — a transcode legitimately shifts
    // timing by a frame or two, and the streaming-shape reference is itself a
    // lower bound.
    if (effectiveDurationMs > 0 && Math.abs(analysis.durationMs - effectiveDurationMs) > 3000) {
      const e = new Error("analysis duration diverges from the committed original");
      e.code = ERROR_CODES.TRANSCODE_FAILED;
      throw e;
    }

    const posterMeta = await probe(posterPath).catch(() => null);
    const [posterSha, analysisSha, posterSize, analysisSize] = await Promise.all([
      sha256File(posterPath),
      sha256File(analysisPath),
      fileSize(posterPath),
      fileSize(analysisPath),
    ]);

    t = Date.now();
    await uploadDerivative(request.posterUpload, posterPath);
    await uploadDerivative(request.analysisUpload, analysisPath);
    timings.upload_ms = Date.now() - t;

    timings.total_ms = Date.now() - started;
    log({
      stage: "succeeded",
      job_id: request.jobId,
      media_id: request.mediaId,
      contract_version: MEDIA_PROCESSING_CONTRACT_VERSION,
      input_size_bytes: inputBytes,
      duration_ms: effectiveDurationMs,
      output_size_bytes: posterSize + analysisSize,
      // The derivative facts are recorded so a completed job can be reconciled
      // from logs alone when a callback is lost. Object paths and hashes are
      // not secrets — both end up in the database — and no signed URL, token or
      // frame content appears here.
      poster_path: request.posterUpload.path,
      poster_sha256: posterSha,
      analysis_path: request.analysisUpload.path,
      analysis_sha256: analysisSha,
      analysis_width: analysis.width,
      analysis_height: analysis.height,
      analysis_duration_ms: analysis.durationMs,
      poster_width: posterMeta?.width ?? null,
      poster_height: posterMeta?.height ?? null,
      poster_size_bytes: posterSize,
      analysis_size_bytes: analysisSize,
      ...timings,
    });

    await postCallback(request, {
      jobId: request.jobId,
      mediaId: request.mediaId,
      processingContractVersion: MEDIA_PROCESSING_CONTRACT_VERSION,
      workerVersion: WORKER_VERSION,
      ffmpegVersion: tools.ffmpeg,
      // `outcome`, not `status`: the callback route owns this contract, and
      // "status" already means the JOB's status on the row it will update.
      outcome: "SUCCEEDED",
      derivatives: [
        {
          derivativeType: "POSTER",
          objectPath: request.posterUpload.path,
          mimeType: "image/webp",
          sizeBytes: posterSize,
          width: posterMeta?.width ?? null,
          height: posterMeta?.height ?? null,
          durationMs: null,
          sha256: posterSha,
        },
        {
          derivativeType: "ANALYSIS_VIDEO",
          objectPath: request.analysisUpload.path,
          mimeType: "video/mp4",
          sizeBytes: analysisSize,
          width: analysis.width,
          height: analysis.height,
          durationMs: analysis.durationMs,
          sha256: analysisSha,
        },
      ],
      timings,
    });
  } catch (e) {
    const errorCode = e?.code ?? "UNKNOWN";
    log({
      stage: "failed",
      job_id: request.jobId,
      media_id: request.mediaId,
      error_code: errorCode,
      message: e?.message,
      ...timings,
    });
    await postCallback(request, {
      jobId: request.jobId,
      mediaId: request.mediaId,
      processingContractVersion: MEDIA_PROCESSING_CONTRACT_VERSION,
      workerVersion: WORKER_VERSION,
      ffmpegVersion: tools.ffmpeg,
      outcome: "FAILED",
      errorCode,
      errorMessage: sanitize(String(e?.message ?? "")).slice(0, 500),
      derivatives: [],
      timings,
    }).catch((ce) => log({ stage: "callback", job_id: request.jobId, error_code: ce?.code, message: ce?.message }));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export const server = createServer((req, res) => {
  // Health proves the process is up and nothing else — no Supabase, no FFmpeg,
  // no renter evidence.
  if (req.method === "GET" && req.url === "/health") {
    return json(res, 200, {
      status: "ok",
      worker: WORKER_VERSION,
      contract: MEDIA_PROCESSING_CONTRACT_VERSION,
    });
  }
  if (req.method === "POST" && req.url === "/process") return handleProcess(req, res);
  return json(res, 404, { status: "not_found" });
});

if (process.env.NODE_ENV !== "test") {
  server.listen(PORT, () => log({ stage: "listening", port: PORT, worker: WORKER_VERSION }));
}

export { writeFile };

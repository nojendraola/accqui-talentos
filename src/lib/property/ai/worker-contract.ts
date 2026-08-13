// The wire contract between Accqui and the private Cloud Run AI worker.
//
// ── ONE DEFINITION, BOTH SIDES ─────────────────────────────────────────────
// The dispatcher builds a request against these schemas and the worker parses
// the SAME schemas — the worker bundles this exact file. Two hand-maintained
// copies of a wire format drift, and the drift is always discovered in
// production by the side that was not updated.
//
// No SDK import, no `server-only`, no Supabase: this file must be loadable by a
// plain Node process that has none of those.
//
// ── WHAT IS DELIBERATELY ABSENT FROM THE REQUEST ───────────────────────────
// Address, postcode, UPRN, coordinates, renter name, email, phone, landlord,
// tenancy, occupancy id, participant id, property id, inspection id. The worker
// orchestrates by `runId` and nothing else, and GEMINI sees only `roomType` and
// the opaque refs — the run id never reaches the model.

import { z } from "zod";
import { AnalysisResponseV1, MEDIA_REF_RE } from "./contracts";

/** Bumped when the request or callback SHAPE changes. */
export const AI_WORKER_CONTRACT_VERSION = 1;

/** Identifies which worker build produced a result. Logged, not persisted. */
export const AI_WORKER_VERSION = "property-ai-worker@1";

const uuid = z.string().uuid();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * One medium the worker must fetch.
 *
 * `downloadUrl` is a SHORT-LIVED, OBJECT-SPECIFIC signed read — never a bucket
 * credential, never a path the worker could vary. The worker cannot list, cannot
 * enumerate and cannot reach any object it was not handed.
 *
 * `expectedSha256` and `expectedSizeBytes` come from `property_ai_run_media`.
 * The worker verifies the bytes it downloaded against them, so a derivative
 * regenerated between dispatch and download fails deterministically instead of
 * being analysed silently under the old identity.
 */
export const WorkerMediaItemV1 = z
  .object({
    ref: z.string().regex(MEDIA_REF_RE),
    kind: z.enum(["PHOTO_ANALYSIS", "VIDEO_ANALYSIS"]),
    downloadUrl: z.string().url(),
    expectedSha256: sha256,
    expectedSizeBytes: z.number().int().positive(),
  })
  .strict();

export const WorkerRequestV1 = z
  .object({
    workerContractVersion: z.literal(AI_WORKER_CONTRACT_VERSION),
    runId: uuid,

    // Pinned by the dispatcher and re-asserted by the worker. A worker running
    // an older build against a newer contract must refuse, not improvise.
    provider: z.literal("gemini"),
    model: z.string().min(1).max(120),
    modelVersion: z.string().min(1).max(120),
    promptContractVersion: z.number().int().positive(),
    taxonomyVersion: z.number().int().positive(),
    contextContractVersion: z.number().int().positive(),

    // The ONLY property fact. Not the scope — that decides who may see an
    // observation and says nothing about how a stain looks.
    roomType: z.string().min(1).max(60),
    instructionRules: z.array(z.string().min(1)).min(1),

    media: z.array(WorkerMediaItemV1).min(1).max(6),

    callbackUrl: z.string().url(),
    /** Run-scoped, high-entropy, short-lived. Only its hash is stored. */
    callbackToken: z.string().min(32).max(200),
  })
  .strict();

export type WorkerRequest = z.infer<typeof WorkerRequestV1>;

/**
 * What the worker reports back. METADATA ONLY — no bytes, no signed URL, no
 * access token, no address.
 *
 * `outcome` is the worker's claim, not a verdict. Accqui re-validates the whole
 * response against the run's own frozen context before a single row is written:
 * "our worker generated it" is not a reason to trust it.
 */
export const WorkerCallbackV1 = z
  .object({
    workerContractVersion: z.literal(AI_WORKER_CONTRACT_VERSION),
    workerVersion: z.string().min(1).max(80),
    runId: uuid,

    provider: z.literal("gemini"),
    model: z.string().min(1).max(120),
    modelVersion: z.string().min(1).max(120),

    outcome: z.enum(["SUCCEEDED", "FAILED"]),

    /** Present on SUCCEEDED. Still faces the full Accqui validation chain. */
    response: AnalysisResponseV1.optional(),

    /** Present on FAILED. Provider-neutral — never a raw Google error body. */
    errorCode: z.string().min(1).max(60).optional(),
    errorDetail: z.string().min(1).max(60).optional(),

    finishReason: z.string().min(1).max(60).nullable().optional(),
    providerRequestId: z.string().max(200).nullable().optional(),

    usage: z
      .object({
        promptTokens: z.number().int().nonnegative().nullable(),
        outputTokens: z.number().int().nonnegative().nullable(),
        thoughtsTokens: z.number().int().nonnegative().nullable(),
        totalTokens: z.number().int().nonnegative().nullable(),
      })
      .strict()
      .optional(),

    latencyMs: z.number().int().nonnegative().optional(),
  })
  .strict()
  .refine(
    (c) => (c.outcome === "SUCCEEDED" ? !!c.response : !!c.errorCode),
    { message: "SUCCEEDED needs a response; FAILED needs an errorCode" },
  );

export type WorkerCallback = z.infer<typeof WorkerCallbackV1>;

// ── SSRF ───────────────────────────────────────────────────────────────────

/**
 * The worker fetches URLs Accqui gave it — and validates them anyway.
 *
 * A compromised or buggy dispatcher is exactly the case this defends against,
 * and the media processor already taught this lesson: a worker that fetches
 * whatever it is told is a request-forgery primitive sitting inside the
 * perimeter, one that can reach the GCE metadata server.
 *
 * Allowlist by HOST, not by pattern-matching for "bad" strings — a denylist of
 * localhost spellings is a game you lose to `0x7f.1` or a DNS name that resolves
 * to loopback.
 */
export function isAllowedDownloadUrl(
  raw: string,
  allowedHosts: readonly string[],
): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.port && url.port !== "443") return false;
  if (url.username || url.password) return false;

  const host = url.hostname.toLowerCase();
  if (!allowedHosts.some((h) => host === h.toLowerCase())) return false;

  // Belt and braces: an allowlisted NAME that is literally an internal address.
  if (
    host === "localhost" ||
    host === "metadata.google.internal" ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "::1" ||
    host.startsWith("[")
  ) {
    return false;
  }
  return true;
}

// The worker's decision-making, with every outbound dependency INJECTED.
//
// ── WHY THIS FILE EXISTS ───────────────────────────────────────────────────
// The security-relevant behaviour of this worker — refusing a metadata-server
// URL, refusing bytes whose SHA does not match, refusing to parse a truncated
// response, retrying a callback without re-calling the model — is exactly the
// behaviour that is hardest to exercise against a live deployment. So the logic
// lives here behind three injected seams, and `index.ts` supplies the real
// implementations. Production runtime is unchanged; the difference is that the
// guards can now be proven without a network, a credential or a bill.

import { createHash } from "node:crypto";
import {
  AI_WORKER_CONTRACT_VERSION,
  AI_WORKER_VERSION,
  isAllowedDownloadUrl,
  type WorkerCallback,
  type WorkerRequest,
} from "@/lib/property/ai/worker-contract";
import type { ProviderResult, RoomAnalysisContext } from "@/lib/property/ai/types";

export const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024;
export const CALLBACK_ATTEMPTS = 3;

export interface WorkerDeps {
  /** Fetch one object. Real impl uses `fetch` with a timeout and no redirects. */
  fetchBytes(url: string): Promise<{ ok: boolean; status: number; bytes: Buffer }>;
  /** Run the model. Real impl is the production Gemini provider under ADC. */
  analyze(context: RoomAnalysisContext, loaded: Map<string, Buffer>): Promise<ProviderResult>;
  /** POST the result. Returns the HTTP status, or null for a transport error. */
  sendCallback(url: string, token: string, body: WorkerCallback): Promise<number | null>;
  log(fields: Record<string, string | number | boolean | null>): void;
  allowedDownloadHosts: readonly string[];
  allowedCallbackHosts: readonly string[];
  /** Injected so a retry test does not actually wait. */
  sleep?(ms: number): Promise<void>;
}

export type DownloadFailure =
  | "SSRF_REFUSED" | "MEDIA_UNREADABLE" | "CONTEXT_TOO_LARGE" | "INPUT_CHANGED";

export async function downloadOne(
  item: WorkerRequest["media"][number],
  deps: Pick<WorkerDeps, "fetchBytes" | "allowedDownloadHosts">,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; code: DownloadFailure }> {
  // Allowlist by HOST. A denylist of "bad" spellings is a game you lose to
  // 0x7f.1, to a DNS name that resolves to loopback, or to a redirect.
  if (!isAllowedDownloadUrl(item.downloadUrl, deps.allowedDownloadHosts)) {
    return { ok: false, code: "SSRF_REFUSED" };
  }
  let res: { ok: boolean; status: number; bytes: Buffer };
  try {
    res = await deps.fetchBytes(item.downloadUrl);
  } catch {
    return { ok: false, code: "MEDIA_UNREADABLE" };
  }
  if (!res.ok) return { ok: false, code: "MEDIA_UNREADABLE" };
  if (res.bytes.byteLength > MAX_DOWNLOAD_BYTES) return { ok: false, code: "CONTEXT_TOO_LARGE" };
  // Size first, then hash: a size mismatch is the cheap check and they mean the
  // same thing — the bytes are not the bytes the dispatcher selected.
  if (res.bytes.byteLength !== item.expectedSizeBytes) return { ok: false, code: "INPUT_CHANGED" };
  const sha = createHash("sha256").update(res.bytes).digest("hex");
  if (sha !== item.expectedSha256) return { ok: false, code: "INPUT_CHANGED" };
  return { ok: true, bytes: res.bytes };
}

export interface CallbackOutcome {
  delivered: boolean;
  attempts: number;
}

/**
 * Deliver the result.
 *
 * Retried, because a callback costs NO model spend — the expensive thing has
 * already happened and re-delivering the same validated payload is free and
 * idempotent on the Accqui side. A 4xx is a verdict rather than a hiccup, so it
 * stops immediately; retrying a rejected callback only repeats the rejection.
 */
export async function deliverCallback(
  url: string,
  token: string,
  body: WorkerCallback,
  deps: Pick<WorkerDeps, "sendCallback" | "log" | "allowedCallbackHosts" | "sleep">,
): Promise<CallbackOutcome> {
  if (!isAllowedDownloadUrl(url, deps.allowedCallbackHosts)) {
    deps.log({ event: "callback_host_refused", runId: body.runId });
    return { delivered: false, attempts: 0 };
  }
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 1; attempt <= CALLBACK_ATTEMPTS; attempt++) {
    const status = await deps.sendCallback(url, token, body);
    if (status !== null && status >= 200 && status < 300) {
      return { delivered: true, attempts: attempt };
    }
    if (status !== null && status >= 400 && status < 500) {
      deps.log({ event: "callback_rejected", runId: body.runId, status });
      return { delivered: false, attempts: attempt };
    }
    deps.log({ event: "callback_retry", runId: body.runId, status: status ?? -1, attempt });
    if (attempt < CALLBACK_ATTEMPTS) await sleep(500 * attempt);
  }
  return { delivered: false, attempts: CALLBACK_ATTEMPTS };
}

const fail = (runId: string, errorCode: string, extra: Partial<WorkerCallback> = {}): WorkerCallback =>
  ({
    workerContractVersion: AI_WORKER_CONTRACT_VERSION,
    workerVersion: AI_WORKER_VERSION,
    runId,
    provider: "gemini",
    model: extra.model ?? "gemini-3.5-flash",
    modelVersion: extra.modelVersion ?? "unknown",
    outcome: "FAILED",
    errorCode,
    ...extra,
  }) as WorkerCallback;

export interface HandleResult {
  outcome: "SUCCEEDED" | "FAILED";
  errorCode?: string;
  observations: number;
  callback: CallbackOutcome;
  /** How many times the model was invoked. Asserted to be at most 1. */
  modelCalls: number;
}

/**
 * One run, end to end, inside the worker.
 *
 * The model is invoked AT MOST ONCE. Callback retries happen after it and never
 * loop back over it — at-most-once spend is a property of this control flow, not
 * a promise in a comment.
 */
export async function handleRun(
  request: WorkerRequest,
  pinned: { model: string; modelVersion: string },
  deps: WorkerDeps,
  validate: (raw: unknown, refs: string[]) =>
    { ok: true; observations: readonly unknown[] } | { ok: false; rejection: { code: string } },
): Promise<HandleResult> {
  const runId = request.runId;
  let modelCalls = 0;
  const send = (body: WorkerCallback) =>
    deliverCallback(request.callbackUrl, request.callbackToken, body, deps);

  // A worker build that disagrees with the dispatcher about the model must
  // refuse rather than quietly analyse under different semantics.
  if (request.model !== pinned.model || request.modelVersion !== pinned.modelVersion) {
    const cb = await send(fail(runId, "CONTRACT_MISMATCH", pinned));
    return { outcome: "FAILED", errorCode: "CONTRACT_MISMATCH", observations: 0, callback: cb, modelCalls };
  }

  const loaded = new Map<string, Buffer>();
  for (const item of request.media) {
    const got = await downloadOne(item, deps);
    if (!got.ok) {
      deps.log({ event: "download_failed", runId, code: got.code, ref: item.ref });
      const code = got.code === "CONTEXT_TOO_LARGE" ? "CONTEXT_TOO_LARGE" : "NO_ELIGIBLE_MEDIA";
      const cb = await send(fail(runId, code, pinned));
      return { outcome: "FAILED", errorCode: code, observations: 0, callback: cb, modelCalls };
    }
    loaded.set(item.ref, got.bytes);
  }

  const context: RoomAnalysisContext = {
    roomType: request.roomType,
    media: request.media.map((m) => ({
      ref: m.ref, kind: m.kind, objectPath: "",
      originalSha256: m.expectedSha256, originalMediaId: "",
    })),
    taxonomyVersion: request.taxonomyVersion,
    promptContractVersion: request.promptContractVersion,
    instructionRules: request.instructionRules,
  };

  modelCalls++;
  const result = await deps.analyze(context, loaded);

  if (!result.ok) {
    const cb = await send(fail(runId, result.code, { ...pinned, errorDetail: result.detail, usage: result.usage }));
    return { outcome: "FAILED", errorCode: result.code, observations: 0, callback: cb, modelCalls };
  }

  // First validation boundary. Accqui validates again on receipt — this one
  // stops an invalid response from ever crossing the network calling itself
  // observations.
  const validated = validate(result.response, request.media.map((m) => m.ref));
  if (!validated.ok) {
    const cb = await send(fail(runId, validated.rejection.code, { ...pinned, usage: result.usage }));
    return { outcome: "FAILED", errorCode: validated.rejection.code, observations: 0, callback: cb, modelCalls };
  }

  deps.log({
    event: "ok", runId, model: pinned.model, mediaCount: request.media.length,
    observations: validated.observations.length,
    totalBytes: [...loaded.values()].reduce((a, b) => a + b.byteLength, 0),
  });

  const cb = await send({
    workerContractVersion: AI_WORKER_CONTRACT_VERSION,
    workerVersion: AI_WORKER_VERSION,
    runId, provider: "gemini", model: pinned.model, modelVersion: pinned.modelVersion,
    outcome: "SUCCEEDED",
    response: { observations: validated.observations } as WorkerCallback["response"],
    providerRequestId: result.providerRequestId,
    usage: result.usage,
  });
  return {
    outcome: "SUCCEEDED", observations: validated.observations.length, callback: cb, modelCalls,
  };
}

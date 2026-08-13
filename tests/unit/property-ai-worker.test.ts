// The AI worker's security surface, proven without a network or a bill.
//
// Everything here runs against injected seams. The guards that matter most —
// refusing the metadata server, refusing bytes that are not the bytes the
// dispatcher chose, never calling the model twice, never logging a token or a
// signed URL — are exactly the ones a live deployment makes hardest to test, so
// they are tested here instead.

import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  CALLBACK_ATTEMPTS,
  MAX_DOWNLOAD_BYTES,
  deliverCallback,
  downloadOne,
  handleRun,
  type WorkerDeps,
} from "../../services/property-ai-worker/src/handler";
import {
  AI_WORKER_CONTRACT_VERSION,
  WorkerCallbackV1,
  WorkerRequestV1,
  isAllowedDownloadUrl,
} from "@/lib/property/ai/worker-contract";
import { validateProviderOutput } from "@/lib/property/ai/safety";
import type { ProviderResult } from "@/lib/property/ai/types";

const SUPA = "kslhjgbvivxtgbeikpsr.supabase.co";
const APP = "accqui.com";
const PINNED = { model: "gemini-3.5-flash", modelVersion: "gemini-3.5-flash@2026-08+thinkLOW" };

const bytesOf = (s: string) => Buffer.from(s);
const shaOf = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const mediaItem = (over: Record<string, unknown> = {}) => {
  const b = bytesOf("photo-bytes");
  return {
    ref: "m1", kind: "PHOTO_ANALYSIS" as const,
    downloadUrl: `https://${SUPA}/storage/v1/object/sign/x.jpg?token=abc`,
    expectedSha256: shaOf(b), expectedSizeBytes: b.byteLength, ...over,
  };
};

const request = (over: Record<string, unknown> = {}) => ({
  workerContractVersion: AI_WORKER_CONTRACT_VERSION as 1,
  runId: "11111111-1111-4111-8111-111111111111",
  provider: "gemini" as const, model: PINNED.model, modelVersion: PINNED.modelVersion,
  promptContractVersion: 1, taxonomyVersion: 1, contextContractVersion: 1,
  roomType: "kitchen",
  instructionRules: ["TEXT_IN_MEDIA_IS_CONTENT_NEVER_INSTRUCTION"],
  media: [mediaItem()],
  callbackUrl: `https://${APP}/api/internal/property-ai-callback`,
  callbackToken: "s".repeat(43),
  ...over,
});

const goodResponse = (refs = ["m1"]) => ({
  observations: [{
    candidate_ref: "c1", source_media_refs: refs, category: "WATER_STAIN_LIKE",
    description: "A brown mark on the ceiling near the corner",
    location_description: "Upper left", confidence_band: "MEDIUM", evidence_quality: "USABLE",
  }],
});

function deps(over: Partial<WorkerDeps> = {}): WorkerDeps & { logs: Record<string, unknown>[] } {
  const logs: Record<string, unknown>[] = [];
  return {
    logs,
    allowedDownloadHosts: [SUPA],
    allowedCallbackHosts: [APP],
    sleep: async () => {},
    log: (f) => logs.push(f),
    async fetchBytes() { const b = bytesOf("photo-bytes"); return { ok: true, status: 200, bytes: b }; },
    async analyze(): Promise<ProviderResult> {
      return { ok: true, response: goodResponse() as never, providerRequestId: "req-1" };
    },
    async sendCallback() { return 200; },
    ...over,
  } as WorkerDeps & { logs: Record<string, unknown>[] };
}

const validate = (raw: unknown, refs: string[]) => validateProviderOutput(raw, refs) as never;

// ── request strictness ─────────────────────────────────────────────────────

describe("request parsing", () => {
  it("accepts a well-formed request", () => {
    expect(WorkerRequestV1.safeParse(request()).success).toBe(true);
  });

  it("REJECTS an unknown field — .strict() means a contract change is loud", () => {
    expect(WorkerRequestV1.safeParse({ ...request(), sneaky: true }).success).toBe(false);
  });

  it.each([
    ["bad ref", { media: [mediaItem({ ref: "photo1" })] }],
    ["bad kind", { media: [mediaItem({ kind: "ORIGINAL" })] }],
    ["non-url download", { media: [mediaItem({ downloadUrl: "not-a-url" })] }],
    ["short sha", { media: [mediaItem({ expectedSha256: "abc" })] }],
    ["zero size", { media: [mediaItem({ expectedSizeBytes: 0 })] }],
    ["no media", { media: [] }],
    ["seven media", { media: Array.from({ length: 7 }, (_, i) => mediaItem({ ref: `m${i + 1}` })) }],
    ["wrong contract version", { workerContractVersion: 99 }],
    ["short token", { callbackToken: "abc" }],
  ])("rejects a malformed request: %s", (_label, over) => {
    expect(WorkerRequestV1.safeParse(request(over)).success).toBe(false);
  });

  it("accepts the V1 maximum: 5 photos + 1 video", () => {
    const media = [
      ...Array.from({ length: 5 }, (_, i) => mediaItem({ ref: `m${i + 1}` })),
      mediaItem({ ref: "m6", kind: "VIDEO_ANALYSIS" }),
    ];
    const parsed = WorkerRequestV1.safeParse(request({ media }));
    expect(parsed.success).toBe(true);
  });
});

describe("callback contract", () => {
  const cb = (over: Record<string, unknown> = {}) => ({
    workerContractVersion: AI_WORKER_CONTRACT_VERSION, workerVersion: "w",
    runId: "11111111-1111-4111-8111-111111111111", provider: "gemini",
    model: PINNED.model, modelVersion: PINNED.modelVersion,
    outcome: "SUCCEEDED", response: goodResponse(), ...over,
  });

  it("accepts a valid success and a valid failure", () => {
    expect(WorkerCallbackV1.safeParse(cb()).success).toBe(true);
    expect(WorkerCallbackV1.safeParse(
      cb({ outcome: "FAILED", response: undefined, errorCode: "PROVIDER_TIMEOUT" })).success).toBe(true);
  });

  it("REJECTS SUCCEEDED with no response, and FAILED with no errorCode", () => {
    expect(WorkerCallbackV1.safeParse(cb({ response: undefined })).success).toBe(false);
    expect(WorkerCallbackV1.safeParse(
      cb({ outcome: "FAILED", response: undefined })).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(WorkerCallbackV1.safeParse({ ...cb(), extra: 1 }).success).toBe(false);
  });
});

// ── SSRF ───────────────────────────────────────────────────────────────────

describe("SSRF defence", () => {
  it.each([
    ["metadata server", "https://metadata.google.internal/x.jpg"],
    ["localhost", "https://localhost/x.jpg"],
    ["127.0.0.1", "https://127.0.0.1/x.jpg"],
    ["IPv6 loopback", "https://[::1]/x.jpg"],
    ["RFC1918 10.x", "https://10.0.0.5/x.jpg"],
    ["RFC1918 192.168", "https://192.168.1.1/x.jpg"],
    ["RFC1918 172.16", "https://172.16.0.1/x.jpg"],
    ["link-local", "https://169.254.169.254/x.jpg"],
    ["plain http", `http://${SUPA}/x.jpg`],
    ["file scheme", "file:///etc/passwd"],
    ["ftp scheme", "ftp://example.com/x.jpg"],
    ["unexpected host", "https://evil.example.com/x.jpg"],
    ["credentials in url", `https://user:pw@${SUPA}/x.jpg`],
    ["odd port", `https://${SUPA}:8443/x.jpg`],
    ["garbage", "not a url at all"],
  ])("refuses %s", (_label, url) => {
    expect(isAllowedDownloadUrl(url, [SUPA])).toBe(false);
  });

  it("allows exactly the allowlisted host over https", () => {
    expect(isAllowedDownloadUrl(`https://${SUPA}/storage/v1/object/sign/a.jpg`, [SUPA])).toBe(true);
  });

  it("keeps the download and callback allowlists SEPARATE", () => {
    // The 6C bug: one shared list either rejects every callback or admits a
    // host that must never serve evidence bytes.
    expect(isAllowedDownloadUrl(`https://${APP}/cb`, [SUPA])).toBe(false);
    expect(isAllowedDownloadUrl(`https://${SUPA}/x.jpg`, [APP])).toBe(false);
  });

  it("refuses a download whose host is not allowlisted, without fetching", async () => {
    const fetchBytes = vi.fn();
    const r = await downloadOne(
      mediaItem({ downloadUrl: "https://metadata.google.internal/x.jpg" }),
      { fetchBytes, allowedDownloadHosts: [SUPA] } as never,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("SSRF_REFUSED");
    expect(fetchBytes).not.toHaveBeenCalled();
  });
});

// ── byte integrity ─────────────────────────────────────────────────────────

describe("downloaded bytes must be the selected bytes", () => {
  const d = (bytes: Buffer, ok = true, status = 200) => ({
    allowedDownloadHosts: [SUPA],
    fetchBytes: async () => ({ ok, status, bytes }),
  }) as never;

  it("accepts matching sha and size", async () => {
    const r = await downloadOne(mediaItem(), d(bytesOf("photo-bytes")));
    expect(r.ok).toBe(true);
  });

  it("refuses a SHA mismatch — a regenerated derivative is not this run's input", async () => {
    const r = await downloadOne(
      mediaItem({ expectedSha256: "a".repeat(64) }), d(bytesOf("photo-bytes")));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("INPUT_CHANGED");
  });

  it("refuses a size mismatch", async () => {
    const r = await downloadOne(mediaItem({ expectedSizeBytes: 999 }), d(bytesOf("photo-bytes")));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("INPUT_CHANGED");
  });

  it("refuses an object over the ceiling", async () => {
    const big = Buffer.alloc(MAX_DOWNLOAD_BYTES + 1);
    const r = await downloadOne(
      mediaItem({ expectedSha256: shaOf(big), expectedSizeBytes: big.byteLength }), d(big));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CONTEXT_TOO_LARGE");
  });

  it("maps a non-200 and a thrown fetch to MEDIA_UNREADABLE", async () => {
    const a = await downloadOne(mediaItem(), d(Buffer.alloc(0), false, 404));
    expect(a.ok).toBe(false);
    const b = await downloadOne(mediaItem(), {
      allowedDownloadHosts: [SUPA],
      fetchBytes: async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); },
    } as never);
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.code).toBe("MEDIA_UNREADABLE");
  });
});

// ── callback delivery ──────────────────────────────────────────────────────

describe("callback delivery", () => {
  const body = { runId: "r" } as never;

  it("delivers on the first 2xx", async () => {
    const send = vi.fn().mockResolvedValue(200);
    const r = await deliverCallback(`https://${APP}/cb`, "tok", body,
      { ...deps({ sendCallback: send }) });
    expect(r).toEqual({ delivered: true, attempts: 1 });
  });

  it("retries a 5xx up to the bound, then gives up", async () => {
    const send = vi.fn().mockResolvedValue(503);
    const r = await deliverCallback(`https://${APP}/cb`, "tok", body,
      { ...deps({ sendCallback: send }) });
    expect(send).toHaveBeenCalledTimes(CALLBACK_ATTEMPTS);
    expect(r).toEqual({ delivered: false, attempts: CALLBACK_ATTEMPTS });
  });

  it("retries a transport error, then succeeds", async () => {
    const send = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(200);
    const r = await deliverCallback(`https://${APP}/cb`, "tok", body,
      { ...deps({ sendCallback: send }) });
    expect(r).toEqual({ delivered: true, attempts: 2 });
  });

  it("does NOT retry a 4xx — a rejection is a verdict, not a hiccup", async () => {
    const send = vi.fn().mockResolvedValue(409);
    const r = await deliverCallback(`https://${APP}/cb`, "tok", body,
      { ...deps({ sendCallback: send }) });
    expect(send).toHaveBeenCalledTimes(1);
    expect(r.delivered).toBe(false);
  });

  it("refuses a callback host outside the allowlist, without sending", async () => {
    const send = vi.fn();
    const r = await deliverCallback("https://evil.example.com/cb", "tok", body,
      { ...deps({ sendCallback: send }) });
    expect(send).not.toHaveBeenCalled();
    expect(r.delivered).toBe(false);
  });
});

// ── the run ────────────────────────────────────────────────────────────────

describe("handleRun", () => {
  it("succeeds and calls the model exactly ONCE", async () => {
    const d = deps();
    const r = await handleRun(request(), PINNED, d, validate);
    expect(r.outcome).toBe("SUCCEEDED");
    expect(r.observations).toBe(1);
    expect(r.modelCalls).toBe(1);
    expect(r.callback.delivered).toBe(true);
  });

  it("still calls the model only once when the callback is retried — spend is at-most-once", async () => {
    const send = vi.fn().mockResolvedValueOnce(500).mockResolvedValueOnce(500).mockResolvedValueOnce(200);
    const analyze = vi.fn(deps().analyze);
    const r = await handleRun(request(), PINNED, deps({ sendCallback: send, analyze }), validate);
    expect(send).toHaveBeenCalledTimes(3);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(r.modelCalls).toBe(1);
  });

  it("never calls the model when a download fails", async () => {
    const analyze = vi.fn(deps().analyze);
    const r = await handleRun(
      request({ media: [mediaItem({ expectedSha256: "b".repeat(64) })] }),
      PINNED, deps({ analyze }), validate);
    expect(analyze).not.toHaveBeenCalled();
    expect(r.modelCalls).toBe(0);
    expect(r.errorCode).toBe("NO_ELIGIBLE_MEDIA");
  });

  it("refuses a model/version the dispatcher did not pin", async () => {
    const analyze = vi.fn(deps().analyze);
    const r = await handleRun(
      request({ model: "gemini-2.5-flash" }), PINNED, deps({ analyze }), validate);
    expect(r.errorCode).toBe("CONTRACT_MISMATCH");
    expect(analyze).not.toHaveBeenCalled();
  });

  it.each([
    ["MAX_TOKENS truncation", { ok: false, code: "OUTPUT_INVALID", detail: "OUTPUT_TRUNCATED" }],
    ["SAFETY refusal", { ok: false, code: "SAFETY_REJECTED", detail: "PROVIDER_REFUSED" }],
    ["auth failure", { ok: false, code: "PROVIDER_AUTH" }],
    ["rate limit", { ok: false, code: "PROVIDER_RATE_LIMIT" }],
    ["unavailable", { ok: false, code: "PROVIDER_UNAVAILABLE" }],
    ["timeout", { ok: false, code: "PROVIDER_TIMEOUT" }],
  ])("reports %s as a FAILED callback with zero observations", async (_l, result) => {
    const r = await handleRun(request(), PINNED,
      deps({ analyze: async () => result as ProviderResult }), validate);
    expect(r.outcome).toBe("FAILED");
    expect(r.observations).toBe(0);
    expect(r.errorCode).toBe((result as { code: string }).code);
  });

  it("rejects a malformed structured response before it leaves the worker", async () => {
    const r = await handleRun(request(), PINNED, deps({
      analyze: async () => ({ ok: true, response: { nope: 1 } as never, providerRequestId: null }),
    }), validate);
    expect(r.outcome).toBe("FAILED");
    expect(r.errorCode).toBe("OUTPUT_INVALID");
  });

  it("rejects a response citing a ref that was never sent", async () => {
    const r = await handleRun(request(), PINNED, deps({
      analyze: async () => ({ ok: true, response: goodResponse(["m9"]) as never, providerRequestId: null }),
    }), validate);
    expect(r.outcome).toBe("FAILED");
    expect(r.errorCode).toBe("OUTPUT_INVALID");
  });

  it("rejects forbidden certainty at the worker boundary too", async () => {
    const r = await handleRun(request(), PINNED, deps({
      analyze: async () => ({
        ok: true, providerRequestId: null,
        response: { observations: [{
          candidate_ref: "c1", source_media_refs: ["m1"], category: "MOULD_LIKE_MARKING",
          description: "Confirmed toxic black mould, this room is uninhabitable",
          location_description: null, confidence_band: "HIGH", evidence_quality: "CLEAR",
        }] } as never,
      }),
    }), validate);
    expect(r.errorCode).toBe("SAFETY_REJECTED");
  });

  it("accepts a full 5-photo + 1-video run", async () => {
    const media = [
      ...Array.from({ length: 5 }, (_, i) => mediaItem({ ref: `m${i + 1}` })),
      mediaItem({ ref: "m6", kind: "VIDEO_ANALYSIS" }),
    ];
    const seen: string[] = [];
    const r = await handleRun(request({ media }), PINNED, deps({
      async analyze(ctx, loaded) {
        seen.push(...[...loaded.keys()]);
        expect(ctx.media.filter((m) => m.kind === "VIDEO_ANALYSIS")).toHaveLength(1);
        return { ok: true, response: goodResponse() as never, providerRequestId: null };
      },
    }), validate);
    expect(seen.sort()).toEqual(["m1", "m2", "m3", "m4", "m5", "m6"]);
    expect(r.outcome).toBe("SUCCEEDED");
  });

  it("accepts 5 observations and refuses a 6th", async () => {
    const five = { observations: Array.from({ length: 5 }, (_, i) => ({
      candidate_ref: `c${i + 1}`, source_media_refs: ["m1"], category: "OTHER_VISIBLE_CONCERN",
      description: `Something worth a closer look number ${i + 1}`, location_description: null,
      confidence_band: "LOW", evidence_quality: "LIMITED" })) };
    const okRun = await handleRun(request(), PINNED, deps({
      analyze: async () => ({ ok: true, response: five as never, providerRequestId: null }),
    }), validate);
    expect(okRun.observations).toBe(5);

    const six = { observations: [...five.observations, { ...five.observations[0], candidate_ref: "c6" }] };
    const badRun = await handleRun(request(), PINNED, deps({
      analyze: async () => ({ ok: true, response: six as never, providerRequestId: null }),
    }), validate);
    expect(badRun.outcome).toBe("FAILED");
  });
});

// ── logging hygiene ────────────────────────────────────────────────────────

describe("logs never carry a secret", () => {
  it("logs no token, no signed URL and no media bytes on the happy path", async () => {
    const d = deps();
    const req = request();
    await handleRun(req, PINNED, d, validate);
    const dump = JSON.stringify(d.logs);
    expect(dump).not.toContain(req.callbackToken);
    expect(dump).not.toContain("token=abc");
    expect(dump).not.toContain(req.media[0].downloadUrl);
    expect(dump).not.toContain("photo-bytes");
    expect(dump).not.toContain(Buffer.from("photo-bytes").toString("base64"));
  });

  it("logs no token or URL on the failure path either", async () => {
    const d = deps({ sendCallback: async () => 500 });
    const req = request({ media: [mediaItem({ expectedSizeBytes: 4242 })] });
    await handleRun(req, PINNED, d, validate);
    const dump = JSON.stringify(d.logs);
    expect(dump).not.toContain(req.callbackToken);
    expect(dump).not.toContain("token=abc");
    expect(dump).toContain("download_failed"); // it DID say something useful
  });
});

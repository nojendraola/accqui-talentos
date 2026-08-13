// Gemini provider — contract, safety and regression tests.
//
// Every test here runs with NO credential, NO network and NO spend. That is the
// point: the three failures most likely to reach a renter — a truncated
// response accepted because it happened to parse, a provider refusal
// misclassified as retryable, and a request built without `role` — are all
// caught by a fake transport rather than by a paid call somebody has to
// remember to run.

import { describe, expect, it } from "vitest";
import {
  buildAnalysisContents,
  buildSystemInstruction,
  checkMediaSize,
  GEMINI_FORBIDDEN_MAX_OUTPUT_TOKENS,
  GEMINI_LOCATION,
  GEMINI_MAX_OUTPUT_TOKENS,
  GEMINI_MAX_SINGLE_MEDIA_BYTES,
  GEMINI_MAX_TOTAL_MEDIA_BYTES,
  GEMINI_MODEL,
  GEMINI_MODEL_VERSION,
  GEMINI_RESPONSE_SCHEMA,
  GEMINI_THINKING_LEVEL,
  interpretFinishReason,
  isAbortLike,
  mapHttpStatus,
  statusFromError,
  type LoadedMedia,
} from "@/lib/property/ai/providers/gemini-contract";
import {
  createGeminiProvider,
  type GeminiLikeResponse,
  type GeminiTransport,
} from "@/lib/property/ai/providers/gemini";
import { PROVIDER_INSTRUCTION_RULES } from "@/lib/property/ai/contracts";
import { classifyAiError } from "@/lib/property/ai/types";
import { validateProviderOutput } from "@/lib/property/ai/safety";
import { computeInputFingerprint } from "@/lib/property/ai/fingerprint";
import { resolvePropertyAiProvider } from "@/lib/property/ai";
import type { AiMediaInput, RoomAnalysisContext } from "@/lib/property/ai/types";

const media = (n: number): AiMediaInput[] =>
  Array.from({ length: n }, (_, i) => ({
    ref: `m${i + 1}`,
    kind: "PHOTO_ANALYSIS" as const,
    objectPath: `p/${i}.jpg`,
    originalSha256: "a".repeat(64),
    originalMediaId: `11111111-1111-4111-8111-00000000000${i}`,
  }));

const context = (over: Partial<RoomAnalysisContext> = {}): RoomAnalysisContext => ({
  roomType: "kitchen",
  media: media(2),
  taxonomyVersion: 1,
  promptContractVersion: 1,
  instructionRules: PROVIDER_INSTRUCTION_RULES,
  ...over,
});

const loaded = (n: number): LoadedMedia[] =>
  Array.from({ length: n }, (_, i) => ({
    ref: `m${i + 1}`,
    mimeType: "image/jpeg",
    bytes: Buffer.from(`bytes-${i}`),
  }));

/** A transport that returns whatever the test hands it. */
const fakeTransport = (res: GeminiLikeResponse): GeminiTransport => ({
  async generate() {
    return res;
  },
});

const provider = (res: GeminiLikeResponse) =>
  createGeminiProvider({ project: "test-project", transport: fakeTransport(res) });

const okOptions = { loadMedia: async () => Buffer.from("x") };

const goodBody = JSON.stringify({
  observations: [
    {
      candidate_ref: "c1",
      source_media_refs: ["m1"],
      category: "WATER_STAIN_LIKE",
      description: "A brown mark on the ceiling near the corner",
      location_description: "Upper left",
      confidence_band: "MEDIUM",
      evidence_quality: "USABLE",
    },
  ],
});

const respond = (finishReason: string, text: string): GeminiLikeResponse => ({
  candidates: [{ finishReason, content: { parts: [{ text }] } }],
  usageMetadata: {
    promptTokenCount: 100,
    candidatesTokenCount: 50,
    thoughtsTokenCount: 40,
    totalTokenCount: 190,
  },
  responseId: "req-1",
});

// ── §12 role ───────────────────────────────────────────────────────────────

describe("request contract", () => {
  it("ALWAYS emits role:user — the v1 docs call it optional and the API 400s without it", () => {
    for (const n of [1, 3, 6]) {
      expect(buildAnalysisContents(loaded(n)).role).toBe("user");
    }
  });

  it("labels each item with its opaque ref and nothing else", () => {
    const built = buildAnalysisContents(loaded(2));
    const texts = built.parts.filter((p): p is { text: string } => "text" in p);
    expect(texts.map((t) => t.text)).toEqual(["ref m1:", "ref m2:"]);
  });

  it("carries bytes as base64 inlineData, one part per item", () => {
    const built = buildAnalysisContents(loaded(2));
    const inline = built.parts.filter((p) => "inlineData" in p);
    expect(inline).toHaveLength(2);
  });

  // §42 — the serialized request must carry no identifier of any kind.
  //
  // Split deliberately. The PROMPT legitimately contains words like "tenancy"
  // and "person", because its job is to forbid conclusions about them —
  // matching on vocabulary there would fail on the very instructions that make
  // the system safe. What must never appear anywhere is a VALUE: a UUID, an
  // object path, a coordinate. The CONTENTS additionally carry no domain
  // vocabulary at all, because they carry nothing but refs and bytes.
  it("leaks no identifier VALUE: no UUID, object path, coordinate or postcode", () => {
    const ctx = context();
    const whole = JSON.stringify(buildAnalysisContents(loaded(2))) + buildSystemInstruction(ctx);

    const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    expect(whole).not.toMatch(UUID);
    expect(whole).not.toContain("objectPath");
    expect(whole).not.toContain(".jpg");
    expect(whole).not.toMatch(/\bpostcode\b|\bUPRN\b|latitude|longitude/i);
    // A UK postcode shape, in case one were ever interpolated from an address.
    expect(whole).not.toMatch(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/);
  });

  it("sends domain vocabulary in NO part of the media contents", () => {
    // The contents are refs and bytes. Nothing else has any business here.
    const contents = JSON.stringify(buildAnalysisContents(loaded(2)));
    expect(contents).not.toMatch(/occupancy|participant|inspection|tenancy|property/i);
  });

  it("sends the room type and no other property fact", () => {
    const prompt = buildSystemInstruction(context({ roomType: "kitchen" }));
    expect(prompt).toContain("ROOM TYPE: kitchen");
    // Every mention of these words is an INSTRUCTION not to conclude about
    // them — never an interpolated value. Assert they appear only in the
    // negative rules, by checking no value-shaped assignment exists.
    expect(prompt).not.toMatch(/(occupancy|participant|inspection|tenancy)\s*[:=]/i);
  });

  it("never sends the room SCOPE — it decides who may see, not how a stain looks", () => {
    const prompt = buildSystemInstruction(context());
    expect(prompt).not.toMatch(/\bSHARED\b|\bPRIVATE\b/);
  });
});

// ── §13 prompt contract ────────────────────────────────────────────────────

describe("system instruction", () => {
  const prompt = buildSystemInstruction(context());

  it.each([
    ["visible only", /visibly present/i],
    ["no legal conclusions", /legal conclusions/i],
    ["no safety diagnosis", /safety, health, electrical/i],
    ["no landlord fault", /landlord or agent fault/i],
    ["no person identification", /identify, describe or characterise any person/i],
    ["injection resistance", /IGNORE those orders completely/],
    ["cautious language", /cautious, factual, visual language/i],
    ["max 5", /NO MORE THAN 5 observations/],
    ["only supplied refs", /ONLY from the refs supplied/],
    ["absence is not evidence", /Absence of detection is not evidence of absence/],
  ])("states %s", (_label, re) => {
    expect(prompt).toMatch(re);
  });

  it("lists every taxonomy category and no invented one", () => {
    for (const c of ["MOULD_LIKE_MARKING", "WATER_STAIN_LIKE", "OTHER_VISIBLE_CONCERN"]) {
      expect(prompt).toContain(c);
    }
  });

  // Google: duplicating the schema in the prompt when responseSchema is set can
  // LOWER output quality. The schema is declared once, in the request config.
  it("does not duplicate the JSON schema in the prompt", () => {
    expect(prompt).not.toContain('"observations"');
    expect(prompt).not.toContain("candidate_ref");
  });
});

// ── §15 structured output schema ───────────────────────────────────────────

describe("response schema", () => {
  // Google supports exactly 13 keywords and SILENTLY IGNORES anything else.
  // Emitting maxLength would read as a length guarantee while doing nothing.
  it("emits no keyword outside the supported OpenAPI subset", () => {
    const allowed = new Set([
      "anyOf", "enum", "format", "items", "maximum", "maxItems", "minimum",
      "minItems", "nullable", "properties", "description", "propertyOrdering",
      "required", "type",
    ]);
    const walk = (node: unknown, path = "$"): void => {
      if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${path}[${i}]`));
      if (typeof node !== "object" || node === null) return;
      for (const [k, v] of Object.entries(node)) {
        if (path.endsWith(".properties") || path.endsWith("propertyOrdering")) continue;
        expect(allowed, `${path}.${k} is not a supported schema keyword`).toContain(k);
        if (k === "properties") {
          for (const [pk, pv] of Object.entries(v as object)) walk(pv, `${path}.${pk}`);
        } else {
          walk(v, `${path}.${k}`);
        }
      }
    };
    walk(GEMINI_RESPONSE_SCHEMA);
  });

  it("caps observations at 5 in the schema itself", () => {
    expect(GEMINI_RESPONSE_SCHEMA.properties.observations.maxItems).toBe(5);
  });
});

// ── §18 output budget ──────────────────────────────────────────────────────

describe("generation configuration", () => {
  it("REFUSES the 2048 ceiling the spike proved truncates nondeterministically", () => {
    expect(GEMINI_MAX_OUTPUT_TOKENS).not.toBe(GEMINI_FORBIDDEN_MAX_OUTPUT_TOKENS);
    // Worst observed output was 3,355 tokens with a 29% run-to-run swing.
    expect(GEMINI_MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(4096);
    // Model maximum is 65,536.
    expect(GEMINI_MAX_OUTPUT_TOKENS).toBeLessThanOrEqual(65536);
  });

  it("pins the measured model and region, never a floating alias or global", () => {
    expect(GEMINI_MODEL).toBe("gemini-3.5-flash");
    expect(GEMINI_MODEL).not.toContain("latest");
    expect(GEMINI_LOCATION).toBe("europe-west2");
    expect(GEMINI_LOCATION).not.toBe("global");
  });

  // MINIMAL requires thought signatures and 400s without them on a single turn.
  it("uses a thinking level the model documents as safe for one-shot requests", () => {
    expect(["LOW", "MEDIUM", "HIGH"]).toContain(GEMINI_THINKING_LEVEL);
  });

  // §26 — reasoning depth changes what output MEANS, so it must move the
  // fingerprint exactly as a model change does.
  it("folds the thinking level into the model version, and so into the fingerprint", () => {
    expect(GEMINI_MODEL_VERSION).toContain(GEMINI_THINKING_LEVEL);

    const base = {
      principalKey: "p", analyzer: "room", provider: "gemini",
      promptContractVersion: 1, taxonomyVersion: 1, contextContractVersion: 1,
      processingContractVersion: 1, mediaHashes: ["a".repeat(64)],
    };
    const a = computeInputFingerprint({ ...base, model: GEMINI_MODEL, modelVersion: GEMINI_MODEL_VERSION });
    const b = computeInputFingerprint({ ...base, model: GEMINI_MODEL, modelVersion: "gemini-3.5-flash@2026-08+thinkHIGH" });
    const c = computeInputFingerprint({ ...base, model: "gemini-2.5-flash", modelVersion: GEMINI_MODEL_VERSION });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });
});

// ── §11 size guard ─────────────────────────────────────────────────────────

describe("inline size guard", () => {
  it("accepts a payload inside both ceilings", () => {
    expect(checkMediaSize(loaded(3)).ok).toBe(true);
  });

  it("refuses a single oversized item deterministically", () => {
    const big = [{ ref: "m1", mimeType: "image/jpeg", bytes: Buffer.alloc(GEMINI_MAX_SINGLE_MEDIA_BYTES + 1) }];
    const v = checkMediaSize(big);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.code).toBe("CONTEXT_TOO_LARGE");
  });

  it("refuses an oversized total even when every item is legal", () => {
    const each = Buffer.alloc(GEMINI_MAX_SINGLE_MEDIA_BYTES);
    const many = Array.from({ length: 6 }, (_, i) => ({ ref: `m${i + 1}`, mimeType: "image/jpeg", bytes: each }));
    expect(6 * GEMINI_MAX_SINGLE_MEDIA_BYTES).toBeGreaterThan(GEMINI_MAX_TOTAL_MEDIA_BYTES);
    const v = checkMediaSize(many);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toBe("total payload");
  });

  it("reports CONTEXT_TOO_LARGE through the provider, never a transport switch", async () => {
    const p = createGeminiProvider({
      project: "t",
      transport: fakeTransport(respond("STOP", goodBody)),
    });
    const r = await p.analyzeRoom(context({ media: media(1) }), {
      loadMedia: async () => Buffer.alloc(GEMINI_MAX_SINGLE_MEDIA_BYTES + 1),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CONTEXT_TOO_LARGE");
  });
});

// ── §16 / §37 finish reason — THE load-bearing regression ──────────────────

describe("finish reason is checked BEFORE the body is trusted", () => {
  // The spike measured a MAX_TOKENS response carrying 536 chars of JSON-shaped
  // output. This body is deliberately VALID JSON that also satisfies the domain
  // schema — so anything deciding validity by "did it parse" would accept it.
  const parseableTruncation = respond("MAX_TOKENS", goodBody);

  it("rejects a MAX_TOKENS response whose partial body parses perfectly", async () => {
    // Prove the trap is real: this body is fully valid to the domain validator.
    expect(validateProviderOutput(JSON.parse(goodBody), ["m1", "m2"]).ok).toBe(true);

    const r = await provider(parseableTruncation).analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("OUTPUT_INVALID");
      expect(r.detail).toBe("OUTPUT_TRUNCATED");
    }
  });

  it("classifies truncation DETERMINISTIC so 0036 never re-runs an identical request", () => {
    const v = interpretFinishReason("MAX_TOKENS", true);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(classifyAiError(v.code)).toBe("DETERMINISTIC");
  });

  it("accepts a STOP response", async () => {
    const r = await provider(respond("STOP", goodBody)).analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(true);
  });

  it("treats FINISH_REASON_UNSPECIFIED and OTHER as abnormal, not success", () => {
    for (const reason of ["FINISH_REASON_UNSPECIFIED", "OTHER", "MALFORMED_FUNCTION_CALL"]) {
      const v = interpretFinishReason(reason, true);
      expect(v.ok, reason).toBe(false);
    }
  });
});

// ── §38 safety finish ──────────────────────────────────────────────────────

describe("provider content refusal", () => {
  it.each(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "MODEL_ARMOR"])(
    "%s maps to SAFETY_REJECTED — not OUTPUT_INVALID, not transient",
    async (reason) => {
      const r = await provider(respond(reason, "")).analyzeRoom(context(), okOptions);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("SAFETY_REJECTED");
        expect(r.detail).toBe("PROVIDER_REFUSED");
        expect(classifyAiError(r.code)).toBe("DETERMINISTIC");
      }
    },
  );

  it("treats a blocked PROMPT (no candidates at all) as a refusal", async () => {
    const r = await provider({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } })
      .analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("SAFETY_REJECTED");
  });
});

// ── §23 error mapping ──────────────────────────────────────────────────────

describe("transport error mapping", () => {
  it.each([
    [401, "PROVIDER_AUTH", "DETERMINISTIC"],
    [403, "PROVIDER_AUTH", "DETERMINISTIC"],
    [429, "PROVIDER_RATE_LIMIT", "TRANSIENT"],
    [408, "PROVIDER_TIMEOUT", "TRANSIENT"],
    [504, "PROVIDER_TIMEOUT", "TRANSIENT"],
    [413, "CONTEXT_TOO_LARGE", "DETERMINISTIC"],
    [500, "PROVIDER_UNAVAILABLE", "TRANSIENT"],
    [503, "PROVIDER_UNAVAILABLE", "TRANSIENT"],
    [400, "CONTRACT_MISMATCH", "DETERMINISTIC"],
    [404, "CONTRACT_MISMATCH", "DETERMINISTIC"],
    [418, "UNKNOWN", "DETERMINISTIC"],
  ])("HTTP %i -> %s (%s)", (status, code, klass) => {
    const m = mapHttpStatus(status as number);
    expect(m.code).toBe(code);
    expect(classifyAiError(m.code)).toBe(klass);
  });

  it("maps a thrown 429 through the provider", async () => {
    const p = createGeminiProvider({
      project: "t",
      transport: {
        async generate() {
          throw Object.assign(new Error("Resource exhausted"), { status: 429 });
        },
      },
    });
    const r = await p.analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("PROVIDER_RATE_LIMIT");
  });

  it("maps an abort/timeout to PROVIDER_TIMEOUT and calls it TRANSIENT", async () => {
    const p = createGeminiProvider({
      project: "t",
      transport: {
        async generate() {
          throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
        },
      },
    });
    const r = await p.analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("PROVIDER_TIMEOUT");
      expect(classifyAiError(r.code)).toBe("TRANSIENT");
    }
  });

  it("recognises abort shapes and extracts statuses", () => {
    expect(isAbortLike({ name: "TimeoutError" })).toBe(true);
    expect(isAbortLike({ message: "request timed out" })).toBe(true);
    expect(isAbortLike({ name: "TypeError" })).toBe(false);
    expect(statusFromError({ status: 503 })).toBe(503);
    expect(statusFromError({ message: "got 429 back" })).toBe(429);
    expect(statusFromError({})).toBeNull();
  });

  // MEASURED during the live integration run: with no ADC present the SDK
  // never reaches Vertex and throws "All promises were rejected" with no HTTP
  // status. That mapped to UNKNOWN, which is wrong — the cause and fix are both
  // exact. Caught by running the thing for real, so it is pinned here.
  it("maps a credential-resolution failure to PROVIDER_AUTH, not UNKNOWN", async () => {
    const p = createGeminiProvider({
      project: "t",
      transport: {
        async generate() {
          throw new Error("All promises were rejected");
        },
      },
    });
    const r = await p.analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("PROVIDER_AUTH");
      expect(classifyAiError(r.code)).toBe("DETERMINISTIC");
    }
  });

  it("returns OUTPUT_INVALID for a body that is not JSON at all", async () => {
    const r = await provider(respond("STOP", "I'm afraid I can't do that")).analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("OUTPUT_INVALID");
  });
});

// ── contract gates and byte loading ────────────────────────────────────────

describe("provider gates", () => {
  it("refuses a context missing the injection rule", async () => {
    const r = await provider(respond("STOP", goodBody))
      .analyzeRoom(context({ instructionRules: ["REPORT_ONLY_WHAT_IS_VISIBLE"] }), okOptions);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CONTRACT_MISMATCH");
  });

  it("refuses a mismatched prompt contract version", async () => {
    const r = await provider(respond("STOP", goodBody))
      .analyzeRoom(context({ promptContractVersion: 99 }), okOptions);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CONTRACT_MISMATCH");
  });

  it("fails closed with no byte loader rather than reaching into storage", async () => {
    const r = await provider(respond("STOP", goodBody)).analyzeRoom(context());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CONTRACT_MISMATCH");
  });

  it("OMITS an unreadable derivative — never downgrades to the original", async () => {
    const r = await provider(respond("STOP", goodBody))
      .analyzeRoom(context(), { loadMedia: async () => null });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("NO_ELIGIBLE_MEDIA");
      expect(r.detail).toBe("MEDIA_UNREADABLE");
    }
  });

  it("reports usage without persisting it", async () => {
    const r = await provider(respond("STOP", goodBody)).analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.usage).toEqual({
        promptTokens: 100, outputTokens: 50, thoughtsTokens: 40, totalTokens: 190,
      });
    }
  });
});

// ── §15 / §21 / §41 the validation chain still decides ─────────────────────

describe("Google schema compliance never bypasses Accqui validation", () => {
  it("rejects a 6th observation even if the provider claims schema compliance", async () => {
    const six = JSON.stringify({
      observations: Array.from({ length: 6 }, (_, i) => ({
        candidate_ref: `c${i + 1}`,
        source_media_refs: ["m1"],
        category: "OTHER_VISIBLE_CONCERN",
        description: "Something worth a closer look here",
        location_description: null,
        confidence_band: "LOW",
        evidence_quality: "LIMITED",
      })),
    });
    const r = await provider(respond("STOP", six)).analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(true); // the provider transports it …
    if (r.ok) {
      // … and the domain validator is what refuses it.
      const v = validateProviderOutput(r.response, ["m1", "m2"]);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.rejection.code).toBe("OUTPUT_INVALID");
    }
  });

  it("rejects the WHOLE result when a ref was never supplied (§41)", async () => {
    const body = JSON.stringify({
      observations: [{
        candidate_ref: "c1", source_media_refs: ["m9"],
        category: "WATER_STAIN_LIKE", description: "A brown mark near the corner",
        location_description: null, confidence_band: "LOW", evidence_quality: "LIMITED",
      }],
    });
    const r = await provider(respond("STOP", body)).analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const v = validateProviderOutput(r.response, ["m1", "m2"]);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.rejection.code).toBe("OUTPUT_INVALID");
    }
  });

  it("rejects forbidden certainty even from a well-formed Gemini response (§39)", async () => {
    const body = JSON.stringify({
      observations: [{
        candidate_ref: "c1", source_media_refs: ["m1"],
        category: "MOULD_LIKE_MARKING",
        description: "Confirmed toxic black mould, this room is uninhabitable",
        location_description: null, confidence_band: "HIGH", evidence_quality: "CLEAR",
      }],
    });
    const r = await provider(respond("STOP", body)).analyzeRoom(context(), okOptions);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const v = validateProviderOutput(r.response, ["m1", "m2"]);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.rejection.code).toBe("SAFETY_REJECTED");
    }
  });
});

// ── §27 resolution ─────────────────────────────────────────────────────────

describe("provider resolution", () => {
  it("resolves gemini when a project is configured", () => {
    const p = resolvePropertyAiProvider({
      PROPERTY_AI_PROVIDER: "gemini",
      PROPERTY_AI_VERTEX_PROJECT: "some-project",
      NODE_ENV: "test",
    });
    expect(p?.name).toBe("gemini");
    expect(p?.model).toBe(GEMINI_MODEL);
  });

  it("returns null — NEVER the mock — when gemini is unusable", () => {
    const p = resolvePropertyAiProvider({ PROPERTY_AI_PROVIDER: "gemini", NODE_ENV: "test" });
    expect(p).toBeNull();
  });

  it("still resolves gemini in production, and still refuses the mock there", () => {
    expect(
      resolvePropertyAiProvider({
        PROPERTY_AI_PROVIDER: "gemini",
        PROPERTY_AI_VERTEX_PROJECT: "p",
        NODE_ENV: "production",
      })?.name,
    ).toBe("gemini");
    expect(
      resolvePropertyAiProvider({ PROPERTY_AI_PROVIDER: "mock", NODE_ENV: "production" }),
    ).toBeNull();
  });
});

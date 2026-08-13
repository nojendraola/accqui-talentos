// The Gemini provider. The ONLY file in the property domain that touches a
// model SDK — enforced by the ESLint boundary in eslint.config.mjs.
//
// ── WHAT CROSSES THIS BOUNDARY ─────────────────────────────────────────────
// Inbound: a room type, opaque refs `m1`…`m6`, and bounded derivative bytes.
// Outbound: a provider-neutral `ProviderResult`. No Gemini type, no Vertex
// response type and no Google error ever escapes this module — everything is
// mapped to the vocabulary in ../types.ts. A leak here would put an SDK shape
// into run persistence, the observation domain and eventually the UI, which is
// exactly the coupling the V1 talent product suffered from.
//
// ── WHAT IT NEVER DOES ─────────────────────────────────────────────────────
// It does not read storage (bytes arrive through an injected loader), it does
// not touch the database, it does not know a property, inspection, occupancy or
// person exists, and it never sees an original — photos enter as the bounded
// analysis derivative and video as ANALYSIS_VIDEO.

import type { GoogleGenAI } from "@google/genai";
import {
  PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
  providerInstructionIsComplete,
} from "../contracts";
import type {
  AnalyzeRoomOptions,
  PropertyAiProvider,
  ProviderResult,
  ProviderUsage,
  RoomAnalysisContext,
} from "../types";
import {
  buildAnalysisContents,
  buildSystemInstruction,
  checkMediaSize,
  GEMINI_ATTEMPT_TIMEOUT_MS,
  GEMINI_CANDIDATE_COUNT,
  GEMINI_LOCATION,
  GEMINI_MAX_OUTPUT_TOKENS,
  GEMINI_MAX_SINGLE_MEDIA_BYTES,
  GEMINI_MAX_TOTAL_MEDIA_BYTES,
  GEMINI_MODEL,
  GEMINI_MODEL_VERSION,
  GEMINI_REQUEST_TIMEOUT_MS,
  GEMINI_RESPONSE_SCHEMA,
  GEMINI_TEMPERATURE,
  GEMINI_THINKING_LEVEL,
  GEMINI_TOP_P,
  interpretFinishReason,
  isAbortLike,
  isCredentialFailure,
  mapHttpStatus,
  mimeTypeForKind,
  statusFromError,
  type GeminiRequestParts,
  type LoadedMedia,
} from "./gemini-contract";

/**
 * Minimal structural view of what we read off a response.
 *
 * Declared locally rather than imported from the SDK so that the SHAPE we
 * depend on is written down and testable. A fake client in a unit test
 * satisfies this without the SDK's full type surface, which is what makes the
 * truncation and refusal regressions runnable with no credential and no spend.
 */
export interface GeminiLikeResponse {
  candidates?: Array<{
    finishReason?: string;
    finishMessage?: string;
    content?: { parts?: Array<{ text?: string }> };
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
  responseId?: string;
}

export interface GeminiTransport {
  generate(request: {
    contents: GeminiRequestParts;
    systemInstruction: string;
    signal: AbortSignal;
  }): Promise<GeminiLikeResponse>;
}

export interface GeminiProviderDeps {
  /** GCP project. Deployment configuration — never a secret, never the model. */
  project: string;
  /**
   * Optional auth override, passed straight to the SDK's `googleAuthOptions`.
   *
   * Production NEVER sets this: `resolvePropertyAiProvider` omits it, so the
   * deployed path is pure Application Default Credentials — which is exactly
   * what a Google-side Cloud Run worker already has, with no key and nothing to
   * configure. The seam exists so a developer machine can supply its own
   * short-lived, keyless credential without the adapter growing an
   * environment-specific credential-loading branch.
   */
  authClient?: unknown;
  /** Injected in tests. Production builds the real Vertex transport. */
  transport?: GeminiTransport;
}

/**
 * The real Vertex transport.
 *
 * Auth is Application Default Credentials and nothing else: no API key, no
 * service-account JSON, no credential in the repo. That is what makes this
 * adapter reusable unchanged from a future Google-side worker running on native
 * Cloud Run ADC — there is no Netlify-shaped credential hack to unpick.
 */
function vertexTransport(project: string, authClient?: unknown): GeminiTransport {
  // The SDK is imported LAZILY, on first call, and the client is built there
  // too. Merely importing this module — which the provider resolver does at
  // process start — therefore loads no Google code and resolves no credentials.
  // `vertexai: true` rather than the newer `enterprise: true`: both resolve to
  // the same flag, but this spelling exists in every 2.x version and is what
  // Google's own Vertex samples use.
  let client: GoogleGenAI | null = null;
  const clientFor = async (): Promise<GoogleGenAI> => {
    if (!client) {
      const { GoogleGenAI: Ctor } = await import("@google/genai");
      client = new Ctor({
        vertexai: true,
        project,
        location: GEMINI_LOCATION,
        ...(authClient
          ? { googleAuthOptions: { authClient } as never }
          : {}),
      });
    }
    return client;
  };

  return {
    async generate({ contents, systemInstruction, signal }) {
      const ai = await clientFor();
      const res = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [contents],
        // MEASURED against node_modules/@google/genai/dist/genai.d.ts: every
        // generation field sits FLAT on `config`. Nesting them under a
        // `generationConfig` key is accepted and then SILENTLY IGNORED — no
        // throw, no warning, and structured output simply would not apply.
        config: {
          systemInstruction,
          temperature: GEMINI_TEMPERATURE,
          topP: GEMINI_TOP_P,
          candidateCount: GEMINI_CANDIDATE_COUNT,
          maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
          responseMimeType: "application/json",
          responseSchema: GEMINI_RESPONSE_SCHEMA as unknown as Record<string, unknown>,
          thinkingConfig: { thinkingLevel: GEMINI_THINKING_LEVEL as never },
          abortSignal: signal,
          // Per-ATTEMPT in SDK 2.16.0. The caller's signal is what bounds total
          // wall-clock, because retries can exceed this.
          httpOptions: { timeout: GEMINI_ATTEMPT_TIMEOUT_MS },
        },
      });
      return res as unknown as GeminiLikeResponse;
    },
  };
}

function readUsage(res: GeminiLikeResponse): ProviderUsage {
  const u = res.usageMetadata ?? {};
  return {
    promptTokens: u.promptTokenCount ?? null,
    // DOCUMENTED: thoughts are NOT inside candidatesTokenCount — they are a
    // separate addend of totalTokenCount. Summing them would double-count.
    outputTokens: u.candidatesTokenCount ?? null,
    thoughtsTokens: u.thoughtsTokenCount ?? null,
    totalTokens: u.totalTokenCount ?? null,
  };
}

/**
 * Structured log line. Deliberately narrow.
 *
 * NEVER logged: media bytes or base64, the rendered prompt, room type, the
 * model's returned text, an access token, an Authorization header, or a signed
 * URL. What a model said about the inside of someone's home is not diagnostic
 * data. Counts, codes and timings are.
 */
function logOutcome(fields: Record<string, string | number | null>): void {
  console.info(`[property-ai.gemini] ${JSON.stringify(fields)}`);
}

export function createGeminiProvider(deps: GeminiProviderDeps): PropertyAiProvider {
  const transport = deps.transport ?? vertexTransport(deps.project, deps.authClient);

  return {
    name: "gemini",
    model: GEMINI_MODEL,
    modelVersion: GEMINI_MODEL_VERSION,

    async analyzeRoom(
      context: RoomAnalysisContext,
      options?: AnalyzeRoomOptions,
    ): Promise<ProviderResult> {
      // Same contract gates the mock enforces. A provider that dropped the
      // prompt-injection rule would be a provider an attacker can address by
      // leaving a note in the room.
      if (!providerInstructionIsComplete(context.instructionRules)) {
        return { ok: false, code: "CONTRACT_MISMATCH" };
      }
      if (context.promptContractVersion !== PROPERTY_AI_ANALYSIS_CONTRACT_VERSION) {
        return { ok: false, code: "CONTRACT_MISMATCH" };
      }
      if (context.media.length === 0) return { ok: false, code: "NO_ELIGIBLE_MEDIA" };

      const loadMedia = options?.loadMedia;
      if (!loadMedia) {
        // Fail closed. Without a loader there are no bytes, and the alternative
        // — reaching into storage from here — is the coupling this seam exists
        // to prevent.
        return { ok: false, code: "CONTRACT_MISMATCH" };
      }

      // ── Bytes ──
      // The running total is checked INSIDE the loop: an oversized payload
      // short-circuits on the item that crosses the line, rather than being
      // fully materialised in memory first and then rejected.
      const loaded: LoadedMedia[] = [];
      let running = 0;
      for (const item of context.media) {
        const bytes = await loadMedia(item);
        if (!bytes) {
          // A derivative we cannot read is OMITTED-by-failure, never downgraded
          // to the original. Handing a model the evidence itself to work around
          // a missing thumbnail would defeat the entire derivative design.
          return { ok: false, code: "NO_ELIGIBLE_MEDIA", detail: "MEDIA_UNREADABLE" };
        }
        running += bytes.byteLength;
        if (
          bytes.byteLength > GEMINI_MAX_SINGLE_MEDIA_BYTES ||
          running > GEMINI_MAX_TOTAL_MEDIA_BYTES
        ) {
          logOutcome({ event: "refused", code: "CONTEXT_TOO_LARGE", ref: item.ref, bytes: running });
          return { ok: false, code: "CONTEXT_TOO_LARGE" };
        }
        loaded.push({ ref: item.ref, mimeType: mimeTypeForKind(item.kind), bytes });
      }

      // Total re-checked for completeness; the loop above is what bounds memory.
      const size = checkMediaSize(loaded);
      if (!size.ok) {
        logOutcome({ event: "refused", code: "CONTEXT_TOO_LARGE", reason: size.reason });
        return { ok: false, code: "CONTEXT_TOO_LARGE" };
      }

      // ── Deadline ──
      // Our own total bound, combined with any caller signal. `httpOptions
      // .timeout` alone is per-attempt and would not cap the whole call.
      const deadline = AbortSignal.timeout(GEMINI_REQUEST_TIMEOUT_MS);
      const signal = options?.signal
        ? AbortSignal.any([options.signal, deadline])
        : deadline;

      const startedAt = Date.now();
      let res: GeminiLikeResponse;
      try {
        res = await transport.generate({
          contents: buildAnalysisContents(loaded),
          systemInstruction: buildSystemInstruction(context),
          signal,
        });
      } catch (error) {
        if (isAbortLike(error)) {
          logOutcome({ event: "failed", code: "PROVIDER_TIMEOUT", ms: Date.now() - startedAt });
          return { ok: false, code: "PROVIDER_TIMEOUT" };
        }
        // Credential resolution fails BEFORE any request, so there is no status
        // to map. Without this it reads as UNKNOWN — "we don't understand" —
        // when in fact the cause and the fix are both exact.
        if (isCredentialFailure(error)) {
          logOutcome({ event: "failed", code: "PROVIDER_AUTH", reason: "credentials", ms: Date.now() - startedAt });
          return { ok: false, code: "PROVIDER_AUTH" };
        }
        const status = statusFromError(error);
        const mapped = status === null ? { code: "UNKNOWN" as const } : mapHttpStatus(status);
        logOutcome({
          event: "failed",
          code: mapped.code,
          status: status ?? null,
          ms: Date.now() - startedAt,
        });
        return { ok: false, code: mapped.code, detail: mapped.detail };
      }

      const latencyMs = Date.now() - startedAt;
      const usage = readUsage(res);
      const candidate = res.candidates?.[0];

      // ── FINISH REASON FIRST. BEFORE PARSING. ──
      // A truncated response is a PREFIX, and a prefix can parse. Deciding
      // validity by whether JSON.parse threw would silently accept a shortened
      // observation list as a complete one.
      const finish = interpretFinishReason(
        candidate?.finishReason,
        !!candidate,
        !!res.promptFeedback?.blockReason,
      );
      if (!finish.ok) {
        logOutcome({
          event: "failed",
          code: finish.code,
          detail: finish.detail,
          finishReason: candidate?.finishReason ?? null,
          finishMessage: candidate?.finishMessage ?? null,
          promptTokens: usage.promptTokens,
          outputTokens: usage.outputTokens,
          thoughtsTokens: usage.thoughtsTokens,
          ms: latencyMs,
        });
        return { ok: false, code: finish.code, detail: finish.detail, usage };
      }

      const text = (candidate?.content?.parts ?? [])
        .map((p) => p.text ?? "")
        .join("");

      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        logOutcome({ event: "failed", code: "OUTPUT_INVALID", reason: "not json", ms: latencyMs });
        return { ok: false, code: "OUTPUT_INVALID", usage };
      }

      logOutcome({
        event: "ok",
        model: GEMINI_MODEL,
        finishReason: candidate?.finishReason ?? null,
        promptTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        thoughtsTokens: usage.thoughtsTokens,
        totalTokens: usage.totalTokens,
        mediaCount: loaded.length,
        mediaBytes: size.totalBytes,
        ms: latencyMs,
      });

      // Returned UNVALIDATED on purpose. `validateProviderOutput` is the
      // authority — Zod (.strict), source refs, taxonomy and forbidden language
      // all still run in ai-service. A provider must not be able to self-certify.
      return {
        ok: true,
        response: parsed as never,
        providerRequestId: res.responseId ?? null,
        usage,
      };
    },
  };
}

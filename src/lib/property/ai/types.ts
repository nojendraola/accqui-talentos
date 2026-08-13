// Provider-neutral contracts. No SDK imports, ever.
//
// Domain code depends on this file and never on a provider. The ESLint boundary
// in eslint.config.mjs enforces it: a Google or Anthropic SDK import outside
// `ai/providers/` is an error, not a review comment. The V1 talent product
// (`src/lib/ai/review.ts`) imports the Anthropic SDK straight into domain code,
// and that is precisely what this layer exists not to repeat.

import type { AnalysisResponse } from "./contracts";

/** One media item the model may look at, addressed ONLY by an opaque ref. */
export interface AiMediaInput {
  /** `m1`, `m2`, … Run-local. The model never sees a UUID. */
  ref: string;
  kind: "PHOTO_ANALYSIS" | "VIDEO_ANALYSIS";
  /** Where the bytes live. Server-side only; never returned to a browser. */
  objectPath: string;
  /** SHA-256 of the ORIGINAL. Part of the fingerprint, never sent to a model. */
  originalSha256: string;
  /** The original this derives from. Resolved server-side on persistence. */
  originalMediaId: string;
}

/**
 * Everything a provider is given.
 *
 * Deliberately absent: renter name, email, address, postcode, coordinates,
 * landlord, tenancy, occupancy ids, participant ids, any database UUID, and the
 * room SCOPE. Scope decides who may see an observation; it says nothing about
 * how a stain looks, and sending it would tell a provider that a room is
 * someone's private bedroom for no interpretive gain.
 */
export interface RoomAnalysisContext {
  /** `kitchen`, `bathroom`, … the only property fact a provider receives. */
  roomType: string;
  media: readonly AiMediaInput[];
  taxonomyVersion: number;
  promptContractVersion: number;
  instructionRules: readonly string[];
}

export type AiFailureClass = "TRANSIENT" | "DETERMINISTIC";

export const AI_ERROR_CODES = [
  "NO_ELIGIBLE_MEDIA",
  "CONTEXT_TOO_LARGE",
  "OUTPUT_INVALID",
  "SAFETY_REJECTED",
  "PROVIDER_TIMEOUT",
  "PROVIDER_RATE_LIMIT",
  "PROVIDER_UNAVAILABLE",
  "CONTRACT_MISMATCH",
  "PROVIDER_AUTH",
  "UNKNOWN",
] as const;

export type AiErrorCode = (typeof AI_ERROR_CODES)[number];

/** Which failures are worth another attempt. */
const TRANSIENT: ReadonlySet<AiErrorCode> = new Set([
  "PROVIDER_TIMEOUT",
  "PROVIDER_RATE_LIMIT",
  "PROVIDER_UNAVAILABLE",
]);

/**
 * Retrying a deterministic failure spends money to obtain a conclusion we
 * already have. A safety refusal and a schema violation will repeat exactly.
 */
export function classifyAiError(code: AiErrorCode): AiFailureClass {
  return TRANSIENT.has(code) ? "TRANSIENT" : "DETERMINISTIC";
}

/**
 * Diagnostic refinement of an `AiErrorCode`. NEVER persisted.
 *
 * 0036 constrains `property_ai_runs.error_code` to a fixed CHECK list, and every
 * mapping this adapter needs already lands on one of those values — so no
 * migration is forced. But two distinctions that matter operationally are lost
 * in that projection:
 *
 *   OUTPUT_TRUNCATED   vs a genuinely malformed response — both OUTPUT_INVALID,
 *                         yet one is fixed by raising a budget and the other is
 *                         a model that broke the contract.
 *   PROVIDER_REFUSED   vs our own forbidden-language layer — both
 *                         SAFETY_REJECTED, yet one happened at Google and the
 *                         other happened here.
 *
 * Carried in memory and in structured logs only. Persisting it is what a
 * migration 0037 would be FOR; it is deliberately not done casually.
 */
export type ProviderFailureDetail =
  | "OUTPUT_TRUNCATED"
  | "PROVIDER_REFUSED"
  | "INVALID_REQUEST"
  | "EMPTY_CANDIDATES"
  | "MEDIA_UNREADABLE"
  | "ABNORMAL_FINISH";

/**
 * Cost/operations counters a provider reports.
 *
 * Also NOT persisted: `property_ai_runs` has no token columns. Measured and
 * logged so a spend decision has real numbers behind it, without inventing
 * schema to hold them.
 */
export interface ProviderUsage {
  promptTokens: number | null;
  outputTokens: number | null;
  /** Reasoning tokens. Billed at the output rate and charged against the
   *  output ceiling — the spike measured them at 76–84% of output. */
  thoughtsTokens: number | null;
  totalTokens: number | null;
}

export type ProviderResult =
  | {
      ok: true;
      response: AnalysisResponse;
      providerRequestId: string | null;
      usage?: ProviderUsage;
    }
  | {
      ok: false;
      code: AiErrorCode;
      detail?: ProviderFailureDetail;
      usage?: ProviderUsage;
    };

/**
 * Reads the bytes behind one media item.
 *
 * INJECTED rather than imported, so a provider never reaches into storage
 * itself. That keeps the adapter reusable from a future Google-side worker where
 * the bytes arrive by a completely different route, and it keeps the Supabase
 * seam in exactly one place. A provider is a transport, not an evidence reader.
 *
 * Returning null means "unreadable" — never "send the original instead".
 */
export type MediaByteLoader = (item: AiMediaInput) => Promise<Buffer | null>;

export interface AnalyzeRoomOptions {
  /**
   * Mandatory in practice. A model request with no ceiling can hold a run row in
   * RUNNING indefinitely, and `runPropertyAiRun` claims the row before calling
   * the provider — so a hung request is a run that never fails and never retries.
   */
  readonly signal?: AbortSignal;
  readonly loadMedia?: MediaByteLoader;
}

/** What every provider implements. One capability, explicit contract. */
export interface PropertyAiProvider {
  readonly name: "mock" | "gemini";
  readonly model: string;
  readonly modelVersion: string;
  analyzeRoom(
    context: RoomAnalysisContext,
    options?: AnalyzeRoomOptions,
  ): Promise<ProviderResult>;
}

import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicVertex } from "@anthropic-ai/vertex-sdk";

// The talent-domain model seam.
//
// ── WHY THIS EXISTS ────────────────────────────────────────────────────────
// Four call sites — review, candidate feedback, feedback safety and interview
// summary — each built their own `new Anthropic({ apiKey })` and each pinned
// the model string separately. Moving providers therefore meant editing four
// files and hoping none drifted. The property domain already learned this
// lesson (`src/lib/property/ai/providers/`); this is the same seam for the
// talent product, which the ESLint boundary explicitly names as the code that
// predates it.
//
// ── DIRECT IS STILL THE DEFAULT ────────────────────────────────────────────
// Introducing a seam must not itself change what production does. With no env
// set, this resolves exactly what the four call sites resolved before: the
// first-party API on ANTHROPIC_API_KEY, same model, same prompts, same bytes
// on the wire. Vertex is opt-in and per-environment.
//
// ── WHY NOT AN AUTOMATIC FALLBACK ──────────────────────────────────────────
// A misconfigured Vertex NEVER silently degrades to the direct API. Those are
// different vendors, different billing, and — once an org has chosen where its
// candidate data may be processed — different answers to a question somebody
// promised an answer to. A misconfiguration fails loudly and visibly, the same
// way `gemini.ts` refuses to fall back to the mock.

/**
 * What the call sites actually use.
 *
 * Deliberately the NARROWER of the two clients' `messages` resources. Vertex
 * exposes no Batches API, so typing this as the first-party `Anthropic` would
 * let a call site reach for `messages.batches` that compiles on direct and
 * throws on Vertex. Structural assignability runs the right way round: the
 * wider first-party resource satisfies this, the narrower Vertex one defines
 * it, and anything absent from Vertex is a compile error rather than a
 * provider-specific runtime surprise.
 */
export type TalentAiClient = Pick<AnthropicVertex, "messages">;

export type TalentAiProvider = "direct" | "vertex";

/**
 * Model identity is provider-shaped, not global.
 *
 * The first-party API takes the bare alias. Vertex addresses a dated snapshot
 * with an `@` separator (`claude-sonnet-4-5@20250929`) — NOT the hyphenated
 * `-20250929` form, which 404s. Keeping both here means a provider switch can
 * never leave a call site asking one vendor for the other's model name.
 */
const MODEL_BY_PROVIDER: Record<TalentAiProvider, string> = {
  direct: "claude-sonnet-4-5",
  vertex: "claude-sonnet-4-5@20250929",
};

function resolveProvider(): TalentAiProvider {
  const raw = process.env.TALENT_AI_PROVIDER?.trim().toLowerCase();
  if (!raw || raw === "direct") return "direct";
  if (raw === "vertex") return "vertex";
  // An unrecognised value is a deployment mistake, not a reason to guess which
  // vendor to bill.
  throw new Error(
    `TALENT_AI_PROVIDER must be "direct" or "vertex" (received "${raw}").`,
  );
}

/**
 * Whether the talent AI can run at all, without constructing a client or
 * naming a vendor-specific variable.
 *
 * The route guards call this. They used to test `ANTHROPIC_API_KEY` directly
 * and tell an operator to set it — advice that becomes actively wrong under
 * Vertex, where that key controls nothing.
 */
export function isTalentAiConfigured(): boolean {
  try {
    return missingConfig() === null;
  } catch {
    // An invalid TALENT_AI_PROVIDER is a configuration failure too.
    return false;
  }
}

/**
 * The specific reason the talent AI cannot run, or null when it can.
 * Operator-facing text: it names the variable that is actually missing for the
 * provider actually selected.
 */
export function missingConfig(): string | null {
  const provider = resolveProvider();
  if (provider === "direct") {
    return process.env.ANTHROPIC_API_KEY
      ? null
      : "AI is not configured yet. Set ANTHROPIC_API_KEY.";
  }
  if (!process.env.TALENT_AI_VERTEX_PROJECT) {
    return "AI is not configured yet. Set TALENT_AI_VERTEX_PROJECT.";
  }
  if (!process.env.TALENT_AI_VERTEX_REGION) {
    return "AI is not configured yet. Set TALENT_AI_VERTEX_REGION.";
  }
  return null;
}

/**
 * The client and the model that belongs to it, resolved together.
 *
 * Returned as a pair deliberately: a caller cannot obtain a Vertex client and
 * then pass the first-party model alias to it.
 */
export function resolveTalentAi(): { client: TalentAiClient; model: string } {
  const provider = resolveProvider();
  const missing = missingConfig();
  if (missing) throw new Error(missing);

  const model = MODEL_BY_PROVIDER[provider];

  if (provider === "direct") {
    return {
      client: new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }),
      model,
    };
  }

  // ── VERTEX AUTH IS ADC, DELIBERATELY ─────────────────────────────────────
  // No API key and no service-account JSON: the SDK resolves Application
  // Default Credentials. On a developer machine that is `gcloud auth
  // application-default login`; on Google compute it is the attached service
  // account, free and rotation-less. There is no key to leak because there is
  // no key. This is the same stance `src/lib/property/ai/providers/gemini.ts`
  // takes, and the org policy that forbids downloadable SA keys is why.
  //
  // NOTE: Netlify has no Google identity, so this branch cannot serve
  // production from a Netlify function today — see `ai-dispatch-pull.ts` for
  // how the property domain inverted that problem.
  return {
    client: new AnthropicVertex({
      projectId: process.env.TALENT_AI_VERTEX_PROJECT,
      region: process.env.TALENT_AI_VERTEX_REGION,
    }),
    model,
  };
}

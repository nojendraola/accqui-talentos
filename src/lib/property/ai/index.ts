// Flags and provider resolution. The only place a provider is chosen.
//
// Off by default, and only the exact string "true" enables — matching
// `isMediaProcessingEnabled` and `isCaptureEnabled`, so an unset, empty or
// typo'd value fails closed. Checked in the SERVER PATH, never only in the UI.

import { createGeminiProvider } from "./providers/gemini";
import { mockProvider } from "./providers/mock";
import type { PropertyAiProvider } from "./types";

export const PROPERTY_AI_FLAG = "PROPERTY_AI_ENABLED";
export const PROPERTY_AI_IMAGE_FLAG = "PROPERTY_AI_IMAGE_ENABLED";
export const PROPERTY_AI_VIDEO_FLAG = "PROPERTY_AI_VIDEO_ENABLED";
export const PROPERTY_AI_PROVIDER_ENV = "PROPERTY_AI_PROVIDER";

/**
 * The GCP project the Vertex call is billed and scoped to.
 *
 * Deployment configuration, not a secret and not a model choice. The MODEL and
 * the REGION stay pinned in code; only "which project" is environmental,
 * because that legitimately differs between a developer machine and a deployed
 * worker.
 */
export const PROPERTY_AI_VERTEX_PROJECT_ENV = "PROPERTY_AI_VERTEX_PROJECT";

type Env = Record<string, string | undefined>;

const on = (env: Env, key: string) => env[key] === "true";

export function isPropertyAiEnabled(env: Env = process.env): boolean {
  return on(env, PROPERTY_AI_FLAG);
}
export function isPropertyAiImageEnabled(env: Env = process.env): boolean {
  return isPropertyAiEnabled(env) && on(env, PROPERTY_AI_IMAGE_FLAG);
}
export function isPropertyAiVideoEnabled(env: Env = process.env): boolean {
  return isPropertyAiEnabled(env) && on(env, PROPERTY_AI_VIDEO_FLAG);
}

export const MAX_AI_RUN_ATTEMPTS = 3;

/**
 * Resolve the configured provider.
 *
 * ── THE MOCK IS REFUSED IN PRODUCTION ──────────────────────────────────────
 * Not a warning, not a log line — null. A mock reaching production would invent
 * observations about a real person's home and present them for acceptance as
 * their own assertion. That must be impossible by construction, not by
 * deployment discipline.
 *
 * The MODEL is never chosen by the environment. It is pinned in versioned code
 * alongside the prompt contract, because an env edit that changed model
 * semantics while the contract version — and therefore the fingerprint — stayed
 * identical would silently change what every subsequent run means.
 */
export function resolvePropertyAiProvider(
  env: Env = process.env,
): PropertyAiProvider | null {
  const requested = env[PROPERTY_AI_PROVIDER_ENV];
  if (!requested || requested === "none") return null;

  if (requested === "mock") {
    if (env.NODE_ENV === "production") {
      console.error("[property-ai] refusing the mock provider in production");
      return null;
    }
    return mockProvider;
  }

  if (requested === "gemini") {
    // ── NEVER FALLS BACK TO THE MOCK ─────────────────────────────────────────
    // A misconfigured Gemini provider silently degrading to invented
    // observations is the single worst failure this system could have: a renter
    // would be offered fabricated candidates about their own home and invited to
    // adopt them as a first-hand assertion. Configured-but-unusable resolves to
    // null, which `runPropertyAiRun` turns into a CONTRACT_MISMATCH failure on
    // the run row. A visible failure, never a quiet substitution.
    const project = env[PROPERTY_AI_VERTEX_PROJECT_ENV] ?? env.GOOGLE_CLOUD_PROJECT;
    if (!project) {
      console.error(
        `[property-ai] gemini requested but ${PROPERTY_AI_VERTEX_PROJECT_ENV} is unset`,
      );
      return null;
    }
    // Credentials are NOT probed here. Application Default Credentials resolve
    // at call time, and an auth failure arrives as a mapped PROVIDER_AUTH — an
    // honest per-run error rather than a resolver that pretends the provider
    // does not exist.
    return createGeminiProvider({ project });
  }

  return null;
}

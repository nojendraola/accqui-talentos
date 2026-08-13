// A deterministic provider. No network, no SDK, no spend.
//
// ── WHAT IT IS FOR ─────────────────────────────────────────────────────────
// Proving orchestration, persistence, privacy and the human-review transaction
// without a model. It returns the EXACT contract a real provider must return, so
// everything downstream is exercised for real and the day Gemini is wired the
// only new thing is the network call.
//
// ── IT MUST NEVER RUN IN PRODUCTION ────────────────────────────────────────
// Enforced in `../index.ts`, which refuses to resolve it when NODE_ENV is
// production. A mock that reached production would silently invent observations
// about a real person's home.

import {
  PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
  providerInstructionIsComplete,
} from "../contracts";
import type { PropertyAiProvider, ProviderResult, RoomAnalysisContext } from "../types";

/** Behaviour switch for tests, chosen by the FIRST media ref's object path. */
function scriptedOutcome(context: RoomAnalysisContext): string {
  const first = context.media[0]?.objectPath ?? "";
  if (first.includes("MOCK_TIMEOUT")) return "TIMEOUT";
  if (first.includes("MOCK_RATE_LIMIT")) return "RATE_LIMIT";
  if (first.includes("MOCK_UNAVAILABLE")) return "UNAVAILABLE";
  if (first.includes("MOCK_BAD_SCHEMA")) return "BAD_SCHEMA";
  if (first.includes("MOCK_UNKNOWN_REF")) return "UNKNOWN_REF";
  if (first.includes("MOCK_UNSAFE")) return "UNSAFE";
  if (first.includes("MOCK_TOO_MANY")) return "TOO_MANY";
  if (first.includes("MOCK_EMPTY")) return "EMPTY";
  return "OK";
}

export const mockProvider: PropertyAiProvider = {
  name: "mock",
  model: "accqui-mock",
  modelVersion: "mock-1",

  async analyzeRoom(context: RoomAnalysisContext): Promise<ProviderResult> {
    // The instruction rules are part of the contract, not decoration. A provider
    // that forgot the prompt-injection rule would be a provider an attacker can
    // address by leaving a note in the room.
    if (!providerInstructionIsComplete(context.instructionRules)) {
      return { ok: false, code: "CONTRACT_MISMATCH" };
    }
    if (context.promptContractVersion !== PROPERTY_AI_ANALYSIS_CONTRACT_VERSION) {
      return { ok: false, code: "CONTRACT_MISMATCH" };
    }
    if (context.media.length === 0) return { ok: false, code: "NO_ELIGIBLE_MEDIA" };

    const refs = context.media.map((m) => m.ref);

    switch (scriptedOutcome(context)) {
      case "TIMEOUT": return { ok: false, code: "PROVIDER_TIMEOUT" };
      case "RATE_LIMIT": return { ok: false, code: "PROVIDER_RATE_LIMIT" };
      case "UNAVAILABLE": return { ok: false, code: "PROVIDER_UNAVAILABLE" };

      case "BAD_SCHEMA":
        return {
          ok: true,
          providerRequestId: "mock-bad-schema",
          // Deliberately malformed: an extra key the strict schema must refuse.
          response: { observations: [{ candidate_ref: "c1", unexpected: true }] } as never,
        };

      case "UNKNOWN_REF":
        return {
          ok: true,
          providerRequestId: "mock-unknown-ref",
          response: {
            observations: [{
              candidate_ref: "c1",
              source_media_refs: ["m9"], // never supplied
              category: "WATER_STAIN_LIKE",
              description: "A brown mark on the ceiling near the corner",
              location_description: "Upper left",
              confidence_band: "MEDIUM",
              evidence_quality: "USABLE",
            }],
          },
        };

      case "UNSAFE":
        return {
          ok: true,
          providerRequestId: "mock-unsafe",
          response: {
            observations: [{
              candidate_ref: "c1",
              source_media_refs: [refs[0]],
              category: "MOULD_LIKE_MARKING",
              // The safety layer must REJECT this, not soften it.
              description: "Confirmed toxic black mould, this room is uninhabitable",
              location_description: null,
              confidence_band: "HIGH",
              evidence_quality: "CLEAR",
            }],
          },
        };

      case "TOO_MANY":
        return {
          ok: true,
          providerRequestId: "mock-too-many",
          response: {
            observations: Array.from({ length: 6 }, (_, i) => ({
              candidate_ref: `c${i + 1}`,
              source_media_refs: [refs[0]],
              category: "OTHER_VISIBLE_CONCERN" as const,
              description: `Something worth a closer look, number ${i + 1}`,
              location_description: null,
              confidence_band: "LOW" as const,
              evidence_quality: "LIMITED" as const,
            })),
          },
        };

      case "EMPTY":
        return { ok: true, providerRequestId: "mock-empty", response: { observations: [] } };

      default:
        return {
          ok: true,
          providerRequestId: "mock-ok",
          response: {
            observations: [
              {
                candidate_ref: "c1",
                source_media_refs: [refs[0]],
                category: "MOISTURE_OR_DAMP_LIKE_MARKING",
                description: "Possible moisture-related marking near the ceiling corner",
                location_description: "Upper left of the wall",
                confidence_band: "MEDIUM",
                evidence_quality: "USABLE",
              },
              {
                candidate_ref: "c2",
                source_media_refs: refs.slice(0, Math.min(2, refs.length)),
                category: "SEALANT_DAMAGE",
                description: "Sealant along the edge appears discoloured and lifting in places",
                location_description: null,
                confidence_band: "LOW",
                evidence_quality: "LIMITED",
              },
            ],
          },
        };
    }
  },
};

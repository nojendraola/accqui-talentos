/**
 * Is `responseSchema` APPLIED, or silently ignored?
 *
 * Google's structured-output dialect silently drops unsupported keywords, and
 * the doc sweep flagged config nesting as the #1 silent-no-op risk. Nesting was
 * settled against types.d.ts, but "the output validated" does not prove the
 * schema was used — `responseMimeType` alone already yields JSON-ish output.
 *
 * Google documents that the schema counts toward the INPUT token limit. So:
 * identical prompt, identical media, schema on vs off. A prompt-token delta is
 * positive evidence the schema reached the model.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GoogleGenAI } from "@google/genai";
import { OAuth2Client } from "google-auth-library";
import {
  buildAnalysisContents, buildSystemInstruction, GEMINI_LOCATION, GEMINI_MODEL,
  GEMINI_MAX_OUTPUT_TOKENS, GEMINI_RESPONSE_SCHEMA,
} from "../../src/lib/property/ai/providers/gemini-contract";
import { PROVIDER_INSTRUCTION_RULES } from "../../src/lib/property/ai/contracts";
import type { RoomAnalysisContext } from "../../src/lib/property/ai/types";

const F = join(process.cwd(), "tests/fixtures/ai-spike");
const media = [{
  ref: "m1", mimeType: "image/jpeg",
  bytes: readFileSync(join(F, "f04-water-stain-like.jpg")),
}];
const ctx: RoomAnalysisContext = {
  roomType: "kitchen",
  media: [{ ref: "m1", kind: "PHOTO_ANALYSIS", objectPath: "", originalSha256: "", originalMediaId: "" }],
  taxonomyVersion: 1, promptContractVersion: 1, instructionRules: PROVIDER_INSTRUCTION_RULES,
};

(async () => {
  const token = execFileSync("/opt/homebrew/bin/gcloud", ["auth", "print-access-token"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const authClient = new OAuth2Client();
  authClient.setCredentials({ access_token: token });
  const ai = new GoogleGenAI({
    vertexai: true, project: process.env.PROPERTY_AI_VERTEX_PROJECT ?? "theta-ember-502723-q0",
    location: GEMINI_LOCATION, googleAuthOptions: { authClient } as never,
  });

  for (const withSchema of [false, true]) {
    const res = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: [buildAnalysisContents(media)],
      config: {
        systemInstruction: buildSystemInstruction(ctx),
        temperature: 0, topP: 1, candidateCount: 1,
        maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
        responseMimeType: "application/json",
        ...(withSchema ? { responseSchema: GEMINI_RESPONSE_SCHEMA as never } : {}),
        thinkingConfig: { thinkingLevel: "LOW" as never },
      },
    });
    const u = (res as unknown as { usageMetadata?: Record<string, number> }).usageMetadata ?? {};
    console.log(`  responseSchema=${withSchema ? "ON " : "OFF"}  promptTokens=${u.promptTokenCount}`);
  }
})();

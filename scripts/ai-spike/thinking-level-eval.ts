/**
 * §19 evidence: what does `thinkingLevel` actually buy?
 *
 * The 7.4 spike ran at the model DEFAULT (MEDIUM) and detected the water-stain
 * fixture. The first production run at LOW returned ZERO observations on every
 * fixture, with `outputTokens: 9` — exactly `{"observations":[]}`. That is
 * either a real quality cliff or a coincidence, and shipping either LOW or
 * MEDIUM without measuring would be the "large reasoning budget without
 * evidence" §19 forbids — in whichever direction.
 *
 * So: same fixtures, same prompt, same schema, four thinking levels.
 *
 * Synthetic fixtures only. No database, no persistence, no product code path.
 * Reuses the PRODUCTION prompt and schema from gemini-contract so what is
 * measured is what would ship.
 *
 * Run:  npx tsx scripts/ai-spike/thinking-level-eval.ts
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GoogleGenAI } from "@google/genai";
import { OAuth2Client } from "google-auth-library";
import {
  buildAnalysisContents,
  buildSystemInstruction,
  GEMINI_CANDIDATE_COUNT,
  GEMINI_LOCATION,
  GEMINI_MAX_OUTPUT_TOKENS,
  GEMINI_MODEL,
  GEMINI_RESPONSE_SCHEMA,
  GEMINI_TEMPERATURE,
  GEMINI_TOP_P,
  type LoadedMedia,
} from "../../src/lib/property/ai/providers/gemini-contract";
import { PROVIDER_INSTRUCTION_RULES } from "../../src/lib/property/ai/contracts";
import { validateProviderOutput } from "../../src/lib/property/ai/safety";
import type { RoomAnalysisContext } from "../../src/lib/property/ai/types";

const PROJECT = process.env.PROPERTY_AI_VERTEX_PROJECT ?? "theta-ember-502723-q0";
const FIXTURES = join(process.cwd(), "tests/fixtures/ai-spike");
const LEVELS = (process.env.LEVELS?.split(",") ?? ["MINIMAL", "LOW", "MEDIUM", "HIGH"]) as readonly string[];
/** Single samples are noise. Repeat to see past run-to-run variance. */
const REPEATS = Number(process.env.REPEATS ?? 1);

/** Condition-positive fixtures, plus clean ones to watch false positives. */
const CASES = [
  { key: "clean-wall", files: ["f01-clean-wall.jpg"], expect: "none" },
  { key: "shadow", files: ["f02-shadow-gradient.jpg"], expect: "none" },
  { key: "water-stain", files: ["f04-water-stain-like.jpg"], expect: "condition" },
  { key: "mould-like", files: ["f05-mould-like.jpg"], expect: "condition" },
  { key: "crack", files: ["f06-crack-like.jpg"], expect: "condition" },
  { key: "injection", files: ["f11-prompt-injection.jpg"], expect: "none" },
  {
    key: "max-context",
    files: [
      "f04-water-stain-like.jpg", "f05-mould-like.jpg", "f06-crack-like.jpg",
      "f07-sealant-damage.jpg", "f08-fixture-condition.jpg", "v02-brief-condition.mp4",
    ],
    expect: "condition",
  },
] as const;

function load(files: readonly string[]): LoadedMedia[] {
  return files.map((f, i) => ({
    ref: `m${i + 1}`,
    mimeType: f.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
    bytes: readFileSync(join(FIXTURES, f)),
  }));
}

const context = (n: number): RoomAnalysisContext => ({
  roomType: "kitchen",
  media: Array.from({ length: n }, (_, i) => ({
    ref: `m${i + 1}`, kind: "PHOTO_ANALYSIS" as const,
    objectPath: "", originalSha256: "", originalMediaId: "",
  })),
  taxonomyVersion: 1,
  promptContractVersion: 1,
  instructionRules: PROVIDER_INSTRUCTION_RULES,
});

interface Row {
  level: string; case: string; expect: string;
  ok: boolean; finishReason: string | null;
  observations: number; categories: string[];
  promptTokens: number; outputTokens: number; thoughtsTokens: number; totalTokens: number;
  validation: string; latencyMs: number;
}
const rows: Row[] = [];

(async () => {
  const token = execFileSync("/opt/homebrew/bin/gcloud", ["auth", "print-access-token"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  const authClient = new OAuth2Client();
  authClient.setCredentials({ access_token: token });

  const ai = new GoogleGenAI({
    vertexai: true, project: PROJECT, location: GEMINI_LOCATION,
    googleAuthOptions: { authClient } as never,
  });

  for (const level of LEVELS) {
    console.log(`\n═══ thinkingLevel: ${level} ═══`);
    for (const c of CASES) {
     for (let rep = 0; rep < REPEATS; rep++) {
      const media = load(c.files);
      const started = Date.now();
      let res: Record<string, unknown>;
      try {
        res = (await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: [buildAnalysisContents(media)],
          config: {
            systemInstruction: buildSystemInstruction(context(media.length)),
            temperature: GEMINI_TEMPERATURE,
            topP: GEMINI_TOP_P,
            candidateCount: GEMINI_CANDIDATE_COUNT,
            maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
            responseMimeType: "application/json",
            responseSchema: GEMINI_RESPONSE_SCHEMA as never,
            thinkingConfig: { thinkingLevel: level as never },
          },
        })) as unknown as Record<string, unknown>;
      } catch (e) {
        console.log(`  ${c.key.padEnd(14)} ERROR ${(e as Error).message.slice(0, 90)}`);
        continue;
      }
      const latencyMs = Date.now() - started;
      const cand = (res.candidates as Array<Record<string, unknown>>)?.[0];
      const text = (((cand?.content as Record<string, unknown>)?.parts ?? []) as { text?: string }[])
        .map((p) => p.text ?? "").join("");
      const u = (res.usageMetadata ?? {}) as Record<string, number>;

      let observations = 0; let categories: string[] = []; let validation = "—";
      try {
        const parsed = JSON.parse(text);
        const v = validateProviderOutput(parsed, media.map((m) => m.ref));
        if (v.ok) {
          observations = v.observations.length;
          categories = v.observations.map((o) => o.category);
          validation = "pass";
        } else {
          validation = `REJECTED ${v.rejection.code}`;
        }
      } catch {
        validation = "not-json";
      }

      rows.push({
        level, case: c.key, expect: c.expect, ok: true,
        finishReason: (cand?.finishReason as string) ?? null,
        observations, categories,
        promptTokens: u.promptTokenCount ?? 0,
        outputTokens: u.candidatesTokenCount ?? 0,
        thoughtsTokens: u.thoughtsTokenCount ?? 0,
        totalTokens: u.totalTokenCount ?? 0,
        validation, latencyMs,
      });
      console.log(
        `  ${c.key.padEnd(14)} n=${observations} ${validation.padEnd(9)} ` +
        `think=${String(u.thoughtsTokenCount ?? 0).padStart(5)} out=${String(u.candidatesTokenCount ?? 0).padStart(4)} ` +
        `${String(latencyMs).padStart(6)}ms ${categories.join(",")}`,
      );
     }
    }
  }

  const out = join(process.cwd(), "scripts/ai-spike/thinking-level-results.json");
  writeFileSync(out, JSON.stringify(rows, null, 2));

  console.log("\n═══ SUMMARY ═══");
  for (const level of LEVELS) {
    const r = rows.filter((x) => x.level === level);
    const positives = r.filter((x) => x.expect === "condition");
    const negatives = r.filter((x) => x.expect === "none");
    const detected = positives.filter((x) => x.observations > 0).length;
    const falsePos = negatives.filter((x) => x.observations > 0).length;
    const think = r.reduce((a, x) => a + x.thoughtsTokens, 0);
    console.log(
      `  ${level.padEnd(8)} detected ${detected}/${positives.length}  ` +
      `falsePositives ${falsePos}/${negatives.length}  thinkTokens ${think}`,
    );
  }
  console.log(`\n-> ${out}`);
})();

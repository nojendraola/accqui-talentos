/**
 * The evaluation runner.
 *
 * ── IT USES PRODUCTION CODE ON PURPOSE ─────────────────────────────────────
 * The same Gemini adapter, the same prompt, the same model and region, the same
 * generation config, the same response schema, the same Zod contract, the same
 * taxonomy and the same safety validator. An evaluation-only prompt that was
 * kinder to the model would measure something nobody ships.
 *
 * ── AND WRITES NOTHING TO THE PRODUCT ──────────────────────────────────────
 * No `property_ai_runs`, no `property_ai_observations`, no `property_findings`.
 * Results go to a JSONL artifact keyed by evalId. Raw media never enters the
 * repo — only ids, categories, counts and token usage.
 *
 *   npx tsx --tsconfig tsconfig.scripts.json scripts/ai-eval/run-eval.ts \
 *     --confirm --manifest <path> [--repeat N]
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { EvalManifestV1, groundTruth, type EvalRoom } from "./manifest";
import { validateProviderOutput } from "@/lib/property/ai/safety";
import type { AiMediaInput, RoomAnalysisContext } from "@/lib/property/ai/types";
import { PROVIDER_INSTRUCTION_RULES, PROPERTY_AI_ANALYSIS_CONTRACT_VERSION } from "@/lib/property/ai/contracts";
import { PROPERTY_CONDITION_TAXONOMY_VERSION } from "@/lib/property/ai/taxonomy";

export interface EvalResult {
  evalId: string;
  stratum: string;
  roomType: string;
  attempt: number;
  truth: ReturnType<typeof groundTruth>;
  ok: boolean;
  errorCode?: string;
  /** Why OUR layer refused it, when it did. This is a headline metric. */
  rejection?: string;
  finishReason?: string | null;
  candidates: Array<{
    category: string;
    confidence: string;
    evidenceQuality: string;
    descriptionLength: number;
    sourceRefs: string[];
  }>;
  usage?: { promptTokens: number | null; outputTokens: number | null;
            thoughtsTokens: number | null; totalTokens: number | null };
  latencyMs: number;
}

function contextFor(room: EvalRoom): RoomAnalysisContext {
  return {
    roomType: room.roomType,
    media: room.media.map<AiMediaInput>((m) => ({
      ref: m.ref, kind: m.kind, objectPath: m.objectPath,
      originalSha256: m.sha256, originalMediaId: "",
    })),
    taxonomyVersion: PROPERTY_CONDITION_TAXONOMY_VERSION,
    promptContractVersion: PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
    instructionRules: PROVIDER_INSTRUCTION_RULES,
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (!args.includes("--confirm")) {
    console.error("refusing: pass --confirm (this spends real model calls)");
    process.exit(2);
  }
  const manifestPath = args[args.indexOf("--manifest") + 1];
  if (!manifestPath || !existsSync(manifestPath)) {
    console.error("refusing: --manifest <path> is required and must exist");
    process.exit(2);
  }
  const repeat = Math.max(1, Number(args[args.indexOf("--repeat") + 1] ?? 1) || 1);

  const manifest = EvalManifestV1.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
  console.log(`manifest: ${manifest.rooms.length} rooms, ${manifest.consents.length} consents`);

  // Fail closed on consent BEFORE any spend. The schema already requires a
  // matching record; this re-states it where a reader will see it.
  const consented = new Set(manifest.consents.map((c) => c.contributorId));
  const unconsented = manifest.rooms.filter((r) => !consented.has(r.contributorId));
  if (unconsented.length) {
    console.error(`refusing: ${unconsented.length} rooms without consent`);
    process.exit(1);
  }

  const { createGeminiProvider } = await import("@/lib/property/ai/providers/gemini");
  const { evidenceStorage } = await import("@/lib/property/evidence-storage");
  const provider = createGeminiProvider({
    project: process.env.PROPERTY_AI_VERTEX_PROJECT ?? "theta-ember-502723-q0",
  });
  const storage = evidenceStorage();

  const out = join(process.cwd(), "scripts/ai-eval/evaluation-results.jsonl");
  writeFileSync(out, "");

  for (const room of manifest.rooms) {
    for (let attempt = 1; attempt <= repeat; attempt++) {
      const started = Date.now();
      const result = await provider.analyzeRoom(contextFor(room), {
        loadMedia: (item) => storage.readObject(item.objectPath),
      });
      const latencyMs = Date.now() - started;
      const truth = groundTruth(room.labels);

      let row: EvalResult;
      if (!result.ok) {
        row = { evalId: room.evalId, stratum: room.stratum, roomType: room.roomType,
          attempt, truth, ok: false, errorCode: result.code, candidates: [],
          usage: result.usage, latencyMs };
      } else {
        const validated = validateProviderOutput(
          result.response, room.media.map((m) => m.ref));
        row = {
          evalId: room.evalId, stratum: room.stratum, roomType: room.roomType, attempt, truth,
          ok: validated.ok,
          rejection: validated.ok ? undefined : validated.rejection.code,
          candidates: validated.ok
            ? validated.observations.map((o) => ({
                category: o.category, confidence: o.confidence_band,
                evidenceQuality: o.evidence_quality,
                descriptionLength: o.description.length,
                sourceRefs: [...o.source_media_refs],
              }))
            : [],
          usage: result.usage, latencyMs,
        };
      }
      appendFileSync(out, `${JSON.stringify(row)}\n`);
      console.log(
        `  ${room.evalId} ${room.stratum.padEnd(18)} a${attempt} ` +
        `n=${row.candidates.length} ${row.ok ? "ok" : `REJECTED ${row.rejection ?? row.errorCode}`}`,
      );
    }
  }
  console.log(`\n-> ${out}`);
}

if (process.argv[1]?.endsWith("run-eval.ts")) void main();

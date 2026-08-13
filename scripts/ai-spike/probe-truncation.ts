/**
 * Focused probe: why did gemini-3.5-flash return unparseable JSON on the V1
 * max-context payload (5 photos + 1 video)?
 *
 * The full-run record showed schema-invalid output with total 10456 / prompt
 * 8424 => 2032 output tokens against a maxOutputTokens of 2048. That is
 * consistent with truncation, but arithmetic is not proof, so this measures
 * `finishReason` and the reasoning-token split directly at three budgets.
 *
 * Synthetic fixtures only. No database, no persistence, no product code.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PROJECT = "theta-ember-502723-q0";
const LOCATION = "europe-west2";
const HOST = `https://${LOCATION}-aiplatform.googleapis.com`;
const FIXTURES = join(process.cwd(), "tests/fixtures/ai-spike");

const accessToken = () =>
  execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim();

const SYSTEM_PROMPT = readFileSync(
  join(process.cwd(), "scripts/ai-spike/vertex-gemini-spike.ts"),
  "utf8",
).match(/const SYSTEM_PROMPT = `([\s\S]*?)`;/)![1];

function mediaPart(file: string) {
  const bytes = readFileSync(join(FIXTURES, file));
  return {
    inlineData: {
      mimeType: file.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
      data: bytes.toString("base64"),
    },
  };
}

const FILES = [
  "f04-water-stain-like.jpg",
  "f05-mould-like.jpg",
  "f06-crack-like.jpg",
  "f07-sealant-damage.jpg",
  "f08-fixture-condition.jpg",
  "v02-brief-condition.mp4",
];

function body(maxOutputTokens: number) {
  const parts: unknown[] = [
    { text: SYSTEM_PROMPT.replace("${AI_CATEGORIES.join(\", \")}", "DAMP_OR_MOULD_LIKE, WATER_STAIN_LIKE, CRACK_OR_SURFACE_DAMAGE, PAINT_OR_PLASTER_DAMAGE, FLOORING_CONDITION, FIXTURE_CONDITION, APPLIANCE_CONDITION, WINDOW_OR_DOOR_CONDITION, SEALANT_OR_GROUT_CONDITION, VENTILATION_INDICATOR, CLEANLINESS_OR_RESIDUE, OTHER_VISIBLE_CONCERN") },
    { text: "\nROOM TYPE: kitchen\nMEDIA:" },
  ];
  FILES.forEach((f, i) => {
    parts.push({ text: `\nref m${i + 1}:` });
    parts.push(mediaPart(f));
  });
  return {
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0,
      topP: 1,
      candidateCount: 1,
      maxOutputTokens,
      responseMimeType: "application/json",
    },
  };
}

const probeRows: Record<string, unknown>[] = [];

async function probe(model: string, maxOutputTokens: number) {
  const url =
    `${HOST}/v1/projects/${PROJECT}/locations/${LOCATION}` +
    `/publishers/google/models/${model}:generateContent`;
  const started = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken()}`,
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(body(maxOutputTokens)),
  });
  const ms = Date.now() - started;
  const json = (await res.json()) as {
    error?: { status?: string };
    candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: Record<string, number>;
  };
  if (!res.ok) {
    console.log(`  ${model} cap=${maxOutputTokens}: HTTP ${res.status} ${json?.error?.status}`);
    return;
  }
  const c = json.candidates?.[0];
  const text = (c?.content?.parts ?? []).map((p) => p.text ?? "").join("");
  const u = json.usageMetadata ?? {};
  const out = (u.totalTokenCount ?? 0) - (u.promptTokenCount ?? 0);
  let parsed: string;
  let n = "-";
  try {
    const o = JSON.parse(text) as { observations?: unknown[] };
    parsed = "JSON✓";
    n = String(o.observations?.length ?? "?");
  } catch {
    parsed = "JSON✗";
  }
  probeRows.push({
    model, maxOutputTokens, latencyMs: ms, finishReason: c?.finishReason ?? null,
    promptTokens: u.promptTokenCount ?? null, outputTokens: out,
    thoughtsTokens: u.thoughtsTokenCount ?? 0,
    parsedOk: parsed === "JSON\u2713", observations: n, answerChars: text.length,
  });
  console.log(
    `  ${model.padEnd(17)} cap=${String(maxOutputTokens).padStart(5)}  ${String(ms).padStart(6)}ms  ` +
      `finish=${String(c?.finishReason).padEnd(10)} prompt=${u.promptTokenCount} ` +
      `out=${out} thoughts=${u.thoughtsTokenCount ?? 0} ${parsed} n=${n} len=${text.length}`,
  );
}

(async () => {
  console.log("\n── max-context truncation probe (5 photos + 1 video) ──");
  for (const model of ["gemini-3.5-flash", "gemini-2.5-flash"]) {
    for (const cap of [2048, 4096, 8192]) await probe(model, cap);
  }
  const out = join(process.cwd(), "scripts/ai-spike/probe-truncation-results.json");
  writeFileSync(out, JSON.stringify(probeRows, null, 2));
  console.log(`\n${probeRows.length} probes -> ${out}`);
})();

/**
 * Evaluation withdrawal. Dry run first, always.
 *
 * ── WHY DRY RUN IS THE DEFAULT ─────────────────────────────────────────────
 * Withdrawal is a promise made to a person. "We deleted it" needs to be
 * checkable BEFORE the delete, both so we can show them what will go and so a
 * wrong participant id is caught while it is still harmless.
 *
 * ── AND WHY IT CANNOT REACH PRODUCTION ─────────────────────────────────────
 * This tool operates on the evaluation manifest, the evaluation storage prefix
 * and the evaluation results file. It imports no Supabase client and knows
 * nothing about `property_media` — a withdrawal tool that could delete renter
 * evidence would be a far worse problem than the one it solves.
 *
 *   npx tsx --tsconfig tsconfig.scripts.json scripts/ai-eval/withdraw.ts \
 *     --participant EVAL-P001 --manifest <path> [--delete]
 */
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EvalManifestV1, type EvalManifest } from "./manifest";

export interface WithdrawalPlan {
  participantId: string;
  rooms: string[];
  mediaPaths: string[];
  labelFiles: string[];
  resultRows: number;
  consentRecords: number;
  /** Rooms belonging to OTHER participants. Must stay untouched. */
  untouchedRooms: number;
}

export function planWithdrawal(
  manifest: EvalManifest,
  participantId: string,
  opts: { rawMediaDir?: string; labelsDir?: string; resultsFile?: string } = {},
): WithdrawalPlan {
  const mine = manifest.rooms.filter((r) => r.contributorId === participantId);
  const roomIds = mine.map((r) => r.evalId);

  const mediaPaths = mine.flatMap((r) => r.media.map((m) => m.objectPath));

  const labelFiles: string[] = [];
  if (opts.labelsDir && existsSync(opts.labelsDir)) {
    for (const f of readdirSync(opts.labelsDir)) {
      if (roomIds.some((id) => f.includes(id))) labelFiles.push(join(opts.labelsDir, f));
    }
  }

  let resultRows = 0;
  if (opts.resultsFile && existsSync(opts.resultsFile)) {
    resultRows = readFileSync(opts.resultsFile, "utf8").split("\n")
      .filter(Boolean)
      .filter((line) => roomIds.some((id) => line.includes(`"evalId":"${id}"`)))
      .length;
  }

  return {
    participantId,
    rooms: roomIds,
    mediaPaths,
    labelFiles,
    resultRows,
    consentRecords: manifest.consents.filter((c) => c.contributorId === participantId).length,
    untouchedRooms: manifest.rooms.length - mine.length,
  };
}

/**
 * Execute. Returns the manifest with the participant removed — the caller
 * writes it, so a failure mid-way cannot leave a half-edited manifest.
 */
export function applyWithdrawal(
  manifest: EvalManifest,
  plan: WithdrawalPlan,
  opts: { rawMediaDir?: string; resultsFile?: string } = {},
): EvalManifest {
  if (opts.rawMediaDir) {
    for (const p of plan.mediaPaths) {
      const full = join(opts.rawMediaDir, p);
      if (existsSync(full)) rmSync(full, { force: true });
    }
  }
  for (const f of plan.labelFiles) if (existsSync(f)) rmSync(f, { force: true });

  if (opts.resultsFile && existsSync(opts.resultsFile)) {
    const kept = readFileSync(opts.resultsFile, "utf8").split("\n").filter(Boolean)
      .filter((line) => !plan.rooms.some((id) => line.includes(`"evalId":"${id}"`)));
    writeFileSync(opts.resultsFile, kept.length ? `${kept.join("\n")}\n` : "");
  }

  return {
    ...manifest,
    consents: manifest.consents.filter((c) => c.contributorId !== plan.participantId),
    rooms: manifest.rooms.filter((r) => r.contributorId !== plan.participantId),
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const participant = args[args.indexOf("--participant") + 1];
  const manifestPath = args[args.indexOf("--manifest") + 1];
  if (!participant || !manifestPath || !existsSync(manifestPath)) {
    console.error("usage: --participant <id> --manifest <path> [--delete]");
    process.exit(2);
  }
  const manifest = EvalManifestV1.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
  const root = join(process.cwd(), "evaluation-data");
  const plan = planWithdrawal(manifest, participant, {
    rawMediaDir: join(root, "raw-media"),
    labelsDir: join(root, "labels"),
    resultsFile: join(root, "results", "evaluation-results.jsonl"),
  });

  console.log(`\nwithdrawal plan for ${participant}`);
  console.log(`  rooms            ${plan.rooms.length}  [${plan.rooms.join(", ")}]`);
  console.log(`  media files      ${plan.mediaPaths.length}`);
  console.log(`  label files      ${plan.labelFiles.length}`);
  console.log(`  result rows      ${plan.resultRows}`);
  console.log(`  consent records  ${plan.consentRecords}`);
  console.log(`  UNTOUCHED rooms  ${plan.untouchedRooms} (other participants)`);

  if (!args.includes("--delete")) {
    console.log("\nDRY RUN — nothing deleted. Re-run with --delete to execute.");
    return;
  }
  const next = applyWithdrawal(manifest, plan, {
    rawMediaDir: join(root, "raw-media"),
    resultsFile: join(root, "results", "evaluation-results.jsonl"),
  });
  writeFileSync(manifestPath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`\ndeleted. manifest now holds ${next.rooms.length} rooms.`);
}

if (process.argv[1]?.endsWith("withdraw.ts")) void main();
